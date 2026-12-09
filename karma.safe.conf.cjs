module.exports = config => config.set({
  frameworks: ['jasmine', '@angular-devkit/build-angular'],
  plugins: [
    require('karma-jasmine'),
    require('karma-chrome-launcher'),
    require('@angular-devkit/build-angular/plugins/karma')
  ],
  browsers: ['ChromeHeadless'],
  reporters: ['dots'],
  singleRun: true,
  browserNoActivityTimeout: 60000,
  browserDisconnectTimeout: 20000,
  client: { jasmine: { random: false } }
});
