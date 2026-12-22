// The model filter kind (`anarcher.model-filter.provider`): a model provider offering only some of another provider's
// models. `mode` "only" is an allowlist, "except" a denylist (a model the source gets later is offered by itself).
// It has no sign-in: each request is authorized by its source. Data only: every facet imports it.
import {
	arr,
	editor,
	type IdOf,
	method,
	nul,
	obj,
	oneOf,
	type Static,
	str,
	union,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { ModelId, ModelInfo, ModelProvider, ModelProviderInfo, ProviderId } from "@earendil-works/pi-roam/v1/providers";
import { messages } from "./messages.ts";
import { modelFilterPlugin } from "./plugin.ts";

/** What the picked models are: the only ones offered, or the ones left out. */
export const FilterMode = oneOf("only", "except");
export type FilterMode = Static<typeof FilterMode>;

/** Which models are picked, and what for. */
export const FilterRule = obj({ mode: FilterMode, models: arr(ModelId, { max: 500 }) });
export type FilterRule = Static<typeof FilterRule>;

/** A model filter's make: its source (never changed after) and its rule. */
export const FilterInput = obj({ source: ProviderId, mode: FilterMode, models: arr(ModelId, { max: 500 }) });

/**
 * Version 1, as it shipped: never edited. Holders built against it (other plugins, open pages, running sessions) bind to
 * a later version through this history; editing it in place takes every filter out of the model lists at the next apply.
 */
const ModelFilterV1 = modelFilterPlugin.thing("provider", {
	implements: ModelProvider,
	version: 1,
	// A person's decision: an agent never widens or narrows its own models by making one.
	make: { atLeast: editor, for: "people" },
	input: FilterInput,
	state: {
		rule: FilterRule,
		/** Every chat model of the source, picked or not. */
		available: arr(ModelInfo),
		/** The source's login (`null`: the source is gone). */
		sourceInfo: union([ModelProviderInfo, nul()]),
	},
	methods: { setRule: method(FilterRule) },
	ticks: {
		see: {
			label: messages.message("tickSee"),
			for: "people",
			gives: ["rule", "available", "sourceInfo"],
			atLeast: viewer,
		},
		filter: { label: messages.message("tickFilter"), for: "people", gives: ["see", "setRule"] },
	},
});

/**
 * A model filter: a model provider over `source`. Version 2 adds the filtered provider and Read the filter: an agent a
 * person gave Admin reads a filter (to propose the same one elsewhere), and never changes one.
 */
export const ModelFilter = ModelFilterV1.evolve(
	(e) =>
		e
			.addState("source", union([ProviderId, nul()]))
			.addTick("inspect", { label: messages.message("tickInspect"), gives: ["rule", "source"] }),
	{ for: { inspect: "agents" } },
);

export type ModelFilterId = IdOf<typeof ModelFilter>;
export const ModelFilterId = str<ModelFilterId>();

/** Whether `rule` offers model `model`. */
export function offers(rule: FilterRule, model: ModelId): boolean {
	return rule.models.includes(model) === (rule.mode === "only");
}

/** The definition field naming the source's kind, whose request code sends the model (read on the worker). */
export const ORIGIN = "modelFilterOrigin";
