// The model filter on a session's worker: a request goes through the request code of the source's kind, named by the
// model's definition (`ORIGIN`), loaded at its first request. The held provider gives the auth.
import { contribute, defineFacet, type KindName, type Provider } from "@earendil-works/pi-roam/v1";
import { lazyStream } from "@earendil-works/pi-roam/v1/worker";
import { thingHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { ModelProviderCode } from "@earendil-works/pi-roam/v1/worker/providers";
import { ModelFilter, ORIGIN } from "./contract.ts";
import { modelFilterPlugin } from "./plugin.ts";

export default defineFacet((host, self) => {
	thingHarness(self, ModelFilter);
	contribute(host, modelFilterPlugin.id("code"), (part) => {
		const code = part.registry(ModelProviderCode);
		const load = async (kind: string) => code.value.get(kind as KindName)?.value.load();
		part.contribute(ModelProviderCode, [{ kind: ModelFilter.name, load: async () => throughOrigin(load) }]);
	});
});

/** Request code that hands each request to its model's origin kind's (`load`; `undefined`: it has none). */
function throughOrigin(load: (kind: string) => Promise<Provider | undefined>): Provider {
	const originOf = async (model: object): Promise<Provider> => {
		const origin = (model as { [ORIGIN]?: unknown })[ORIGIN];
		const provider = typeof origin === "string" ? await load(origin) : undefined;
		if (provider === undefined) throw new Error(`model-filter: no request code for ${String(origin)}`);
		return provider;
	};
	return {
		id: ModelFilter.name,
		name: "Model filter",
		// The held provider lists the models and gives the auth.
		auth: { apiKey: { name: "Model filter", resolve: async () => undefined } },
		getModels: () => [],
		stream: (model, context, options) =>
			lazyStream(
				model,
				async () => {
					const provider = await originOf(model);
					// Request code checks pi-ai's provider id.
					return provider.stream({ ...model, provider: provider.id }, context, options);
				},
				undefined,
				options?.signal,
			),
		streamSimple: (model, context, options) =>
			lazyStream(
				model,
				async () => {
					const provider = await originOf(model);
					return provider.streamSimple({ ...model, provider: provider.id }, context, options);
				},
				undefined,
				options?.signal,
			),
	};
}
