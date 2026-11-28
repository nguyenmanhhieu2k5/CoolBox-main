// Expo config plugin: keep the constructor Room creates by reflection in R8-minified release builds.
//
// expo-background-task uses WorkManager 2.10, which depends on Room 2.6.1. Room's consumer rule is
// only `-keep class * extends androidx.room.RoomDatabase`. In R8 full mode (the AGP 8 default) that
// keeps the class name but not its no-arg constructor, so WorkManager's startup initializer fails with
// `NoSuchMethodException: androidx.work.impl.WorkDatabase_Impl.<init> []` and the app crashes on launch.
// Re-applied on every `expo prebuild` (incl. --clean).
const fs = require('fs');
const path = require('path');
const { withDangerousMod } = require('expo/config-plugins');

const RULE = '-keep class * extends androidx.room.RoomDatabase { <init>(); }';

module.exports = function withRoomKeepRules(config) {
  return withDangerousMod(config, [
    'android',
    async (cfg) => {
      const file = path.join(cfg.modRequest.platformProjectRoot, 'app', 'proguard-rules.pro');
      const src = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
      if (!src.includes(RULE)) {
        fs.writeFileSync(file, `${src.trimEnd()}\n\n# WorkManager/Room constructor (plugins/withRoomKeepRules.js)\n${RULE}\n`);
      }
      return cfg;
    },
  ]);
};
