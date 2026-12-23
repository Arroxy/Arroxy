// The environment for a test that gives what it starts a home of its own.

/**
 * This process's environment without the user folders it names apart from
 * the home: Arroxy's data folder and XDG's.  Some machines set those for
 * everyone (GitHub's Linux image, XDG_CONFIG_HOME), and they win over HOME,
 * so tests that each make a home would share one folder.  XDG_RUNTIME_DIR
 * stays: it is no folder of the home's, and the display's socket is in it.
 */
export const environmentForOwnHome = (): NodeJS.ProcessEnv => {
  const {
    ARROXY_DATA: _data,
    XDG_CONFIG_HOME: _config,
    XDG_DATA_HOME: _share,
    XDG_CACHE_HOME: _cache,
    XDG_STATE_HOME: _state,
    ...env
  } = process.env;
  return env;
};
