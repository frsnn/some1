/* global __dirname */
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

  const envGoogleServices = process.env.GOOGLE_SERVICES_JSON;
  const localGoogleServicesPath = path.resolve(__dirname, 'google-services.json');

  if (envGoogleServices && fs.existsSync(envGoogleServices)) {
    config.android.googleServicesFile = envGoogleServices;
  } else if (fs.existsSync(localGoogleServicesPath)) {
    config.android.googleServicesFile = './google-services.json';
  }

  return config;
};
