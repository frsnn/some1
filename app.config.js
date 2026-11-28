const fs = require('fs');
const path = require('path');
const appJson = require('./app.json');

module.exports = () => {
  const config = {
    ...appJson.expo,
    android: {
      ...appJson.expo.android,
    },
  };

  const googleServicesPath = path.resolve(__dirname, 'google-services.json');
  if (fs.existsSync(googleServicesPath)) {
    config.android.googleServicesFile = './google-services.json';
  }

  return config;
};
