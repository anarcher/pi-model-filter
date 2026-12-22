// The model filter on a session's worker: a request goes through the request code of the source's kind, named by the
// model's definition (`ORIGIN`), loaded at its first request. The held provider gives the auth.
import {
	agentTool,
	arr,
	contribute,
	defineFacet,
	type KindName,
	nul,
	obj,
	type Provider,
	union,
	Workspace,
} from "@earendil-works/pi-roam/v1";
import { ModelId, ProviderId } from "@earendil-works/pi-roam/v1/providers";
import { chord, lazyStream } from "@earendil-works/pi-roam/v1/worker";
import {
	answered,
	defineTool,
	getThingWith,
	thingHarness,
	thingTools,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { ModelProviderCode } from "@earendil-works/pi-roam/v1/worker/providers";
import { FilterMode, ModelFilter, ModelFilterId, ORIGIN } from "./contract.ts";
import { modelFilterPlugin } from "./plugin.ts";

export default defineFacet((host, self) => {
	// Held by the providers plugin's part, which needs the kind here beside its tools.
	thingHarness(self, ModelFilter);
	thingTools(self, ModelFilter, {
		description: "Model filters: model providers offering only some of another provider's models.",
		tools: () => [config()],
	});
	contribute(host, modelFilterPlugin.id("code"), (part) => {
		const code = part.registry(ModelProviderCode);
		const load = async (kind: string) => code.value.get(kind as KindName)?.value.load();
		part.contribute(ModelProviderCode, [{ kind: ModelFilter.name, load: async () => throughOrigin(load) }]);
	});
});

/** anarcher__model_filter__provider__config: a filter's source and rule. */
function config() {
	return defineTool({
		name: "config",
		description:
			"Reads a model filter (`filter`: a thing of this kind): the provider it filters (`source`), its `mode` (`only`: " +
			"just `models` are offered; `except`: all but them) and `models`. Needs Admin on it. Only a person makes or " +
			`changes one: ask with ${agentTool(Workspace.name, "request")}, this answer as \`prefill.input\`.`,
		parameters: obj({ filter: ModelFilterId }),
		structuredOutputSchema: obj({ source: union([ProviderId, nul()]), mode: FilterMode, models: arr(ModelId) }),
		replay: "safe",
		execute: async ({ filter }, _api, context) =>
			answered(
				await chord(async (ctx) => {
					const { source, rule } = await getThingWith(ModelFilter, filter, "inspect", ctx);
					return { source: source.value, ...rule.value };
				}, context),
			),
	});
}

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
