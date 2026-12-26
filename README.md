# Model filter

A Pi Roam model provider that offers only some of another provider's models, for example per project. It has no sign-in
of its own: each request uses the sign-in of the provider it filters, so a subscription works too.

- **Only picked models** (an allowlist): a model the provider gets later is not offered.
- **All but picked models** (a denylist): a model the provider gets later is offered.

## Install

Needs Pi Roam 1.10.0 or newer.

```sh
pi-roam plugin install git:github.com/anarcher/pi-model-filter
```

Or on the Plugins page: Add plugin, with `git:github.com/anarcher/pi-model-filter` as the source.

## Use

1. In the project's Settings: New here → Model provider → Model filter. Choose the provider, the mode and the models.
2. In the same Settings, open each provider from above and choose Disable here. The filter keeps working.
3. Set the project's Session defaults to a model of the filter.

One filter covers one provider: make another for a second one. Change the picked models in the filter's Settings.

## Limits

- An Admin of the project can enable the providers again: a guard rail, not an enforcement.
- Image and classifier models are not offered through a filter.
- A provider with changes to its own configuration (address, headers, custom models) refuses a filter's requests.
- Sessions using a disabled provider need a model of the filter.

## Develop

```sh
npm install --ignore-scripts
npm run format
npm run check
npm test
```

## License

[MIT](LICENSE).
