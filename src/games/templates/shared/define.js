// Bind a separate configuration to each preview without mutating imported defaults.
export function defineTemplate(defaults, spec) {
  function configure(config = defaults) {
    return {
      ...spec, config, configure, title: config.title,
      controls: typeof spec.controls === 'function' ? spec.controls(config) : spec.controls,
      setup: ctx => spec.setup(ctx, config),
    }
  }
  return configure()
}
