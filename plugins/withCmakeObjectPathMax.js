// Expo config plugin: Windows MAX_PATH workaround for local Android builds.
//
// The ninja 1.10 bundled with Android SDK CMake 3.22.1 is not long-path aware,
// and React Native codegen object paths repeat the absolute project path, so
// `ninja: error: mkdir(...): No such file or directory` appears on Windows.
// Setting CMAKE_OBJECT_PATH_MAX makes CMake hash over-long object paths.
// Harmless on macOS/Linux/EAS. Re-applied on every `expo prebuild` (incl. --clean).
const { withAppBuildGradle } = require('expo/config-plugins');

const FLAG = '-DCMAKE_OBJECT_PATH_MAX=';

module.exports = function withCmakeObjectPathMax(config, props = {}) {
  const max = props.max || 240;
  return withAppBuildGradle(config, (cfg) => {
    const src = cfg.modResults.contents;
    if (src.includes(FLAG)) return cfg;

    const anchor = /defaultConfig\s*\{/;
    if (!anchor.test(src)) {
      throw new Error('withCmakeObjectPathMax: không tìm thấy khối defaultConfig trong android/app/build.gradle');
    }
    cfg.modResults.contents = src.replace(
      anchor,
      (m) => `${m}
        // Windows MAX_PATH workaround (plugins/withCmakeObjectPathMax.js)
        externalNativeBuild {
            cmake {
                arguments "${FLAG}${max}"
            }
        }
`
    );
    return cfg;
  });
};
