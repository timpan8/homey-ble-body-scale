'use strict';

const ScaleDevice = require('../scale/device');

/**
 * A scale of unknown make whose weight position in the BLE advertisement was learned
 * during pairing. The app decodes its weighings with getRecipe() and getAddress().
 */
class GenericScaleDevice extends ScaleDevice {

  getRecipe() {
    return this.getStoreValue('recipe') || null;
  }

}

module.exports = GenericScaleDevice;
