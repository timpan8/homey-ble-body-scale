'use strict';

const Homey = require('homey');
const { weighingLabel } = require('../../lib/format');
const { ext } = require('../../lib/capids');

/**
 * The scale itself. Shows the latest weighing (whoever it was), when the scale was
 * last heard, and how many weighings are waiting to be assigned to a person.
 */
class ScaleDevice extends Homey.Device {

  async onInit() {
    for (const cap of this.driver.manifest.capabilities) {
      if (!this.hasCapability(cap)) await this.addCapability(cap).catch(this.error);
    }
    if (this.hasCapability('unassigned_count')) await this.removeCapability('unassigned_count').catch(this.error); // before 1.11
    // Bluetooth scanning on/off – on by default. Optional: lets a flow scan only when e.g. the
    // bathroom zone is active ("When Bathroom becomes active → Turn on Scale").
    if (this.getCapabilityValue('onoff') == null) await this.setCapabilityValue('onoff', true).catch(this.error);
    this.registerCapabilityListener('onoff', async (on) => {
      this.log(`Scanning turned ${on ? 'on' : 'off'}`);
      // The value is stored after this listener returns; wake the scan loop just after that.
      this.homey.setTimeout(() => this.homey.app.wakeScanner(), 200);
    });
    // "It was a guest" – removes the latest unknown weighing.
    this.registerCapabilityListener('button.guest', async () => {
      const list = this.homey.app.getUnassigned();
      if (list.length) await this.homey.app.discardWeighing(list[list.length - 1].id);
    });
    await this.showUnassigned(this.homey.app.getUnassigned());
    // Persons added before the scale existed: lock them to this scale – only when it is the
    // only scale, so adding a second (or replacement) scale doesn't lock everyone to the first.
    if (this.homey.app.getScales().length !== 1) return;
    for (const person of this.homey.app.getPersons()) {
      if (!person.getSettings().scale_address) {
        await person.setSettings({ scale_address: this.getAddress() }).catch(this.error);
      }
    }
  }

  getAddress() {
    return String(this.getStoreValue('address') || this.getData().id || '').toLowerCase();
  }

  matchesAddress(address) {
    return !address || this.getAddress() === String(address).toLowerCase();
  }

  formatTime(t) {
    return new Date(t).toLocaleString(this.homey.__('last_weighing_locale'), {
      timeZone: this.homey.clock.getTimezone(), dateStyle: 'short', timeStyle: 'short',
    });
  }

  async set(cap, value) {
    const id = ext(cap);
    if (this.hasCapability(id)) await this.setCapabilityValue(id, value).catch(this.error);
  }

  async setSeen(t) {
    await this.set('scale_last_seen', this.formatTime(t));
  }

  async showWeighing(m, personName) {
    await this.set('measure_weight', Math.round(m.weight * 100) / 100);
    await this.set('last_person', personName || this.homey.__('scale.unknown_person'));
    await this.set('last_weighing', this.formatTime(m.t || Date.now()));
  }

  async showUnassigned(list) {
    const latest = list.length ? list[list.length - 1] : null;
    const label = latest ? weighingLabel(latest, this.homey.__('last_weighing_locale'), this.homey.clock.getTimezone()) : null;
    await this.set('unassigned_count', list.length);
    await this.set('unassigned_latest', label || '–');

    // The guest button is only there while something is unknown, and says what it removes.
    if (latest && !this.hasCapability('button.guest')) await this.addCapability('button.guest').catch(this.error);
    if (!latest && this.hasCapability('button.guest')) await this.removeCapability('button.guest').catch(this.error);
    if (latest && label !== this.guestLabel) {
      this.guestLabel = label;
      await this.setCapabilityOptions('button.guest', {
        title: { en: `It was a guest: ${label}`, sv: `Det var en gäst: ${label}` },
        desc: { en: 'Removes the latest unknown weighing.', sv: 'Tar bort den senaste okända vägningen.' },
      }).catch(this.error);
    }
  }

}

module.exports = ScaleDevice;
