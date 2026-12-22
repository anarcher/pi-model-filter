// The model filter on the server. `FilterSource` reads a filter's source as the server, so a source disabled in a
// project still serves the filter there; `FilterModels` applies the rule. A maker must be let in on the source where
// they make the filter, or a filter would hand out a login its maker can't reach.
import {
	arr,
	awaitWithContext,
	type Context,
	defineFacet,
	type FacetHost,
	type InterfaceRef,
	invalid,
	isChordError,
	type JsonValue,
	method,
	nul,
	obj,
	PersonId,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	type Reference,
	type RefState,
	ThingId,
	ThingPlace,
	union,
	unknown,
	until,
	untilAborted,
	type Watchable,
	WorkspaceId,
	withCancel,
} from "@earendil-works/pi-roam/v1";
import {
	DEFAULT_PROMPT_CACHE,
	ModelId,
	ModelInfo,
	ModelProvider,
	ModelProviderInfo,
	ModelsRefreshedAt,
	PromptCache,
	ProviderId,
	type ProviderTypeId,
	RequestAuth,
} from "@earendil-works/pi-roam/v1/providers";
import { givesTo, ServerRuntime, Things, thingAs, thingServer } from "@earendil-works/pi-roam/v1/server";
import { ModelDefinitions, ModelRows, modelRows, setPromptCache } from "@earendil-works/pi-roam/v1/server/providers";
import { FilterRule, ModelFilter, type ModelFilterId, ORIGIN, offers } from "./contract.ts";
import { messages } from "./messages.ts";
import { modelFilterPlugin } from "./plugin.ts";

const Stored = modelFilterPlugin.thingValue(ModelFilter, "filter", {
	version: 1,
	schema: union([obj({ source: ProviderId, rule: FilterRule }), nul()]),
	empty: null,
});

const PromptCacheValue = modelFilterPlugin.thingValue(ModelFilter, "prompt-cache", {
	version: 1,
	schema: PromptCache,
	empty: DEFAULT_PROMPT_CACHE,
});

/** A source as the server reads it; no login and no models while it is gone or its place archived. */
const FilterSource = modelFilterPlugin.local("source", {
	version: 1,
	params: { source: ProviderId },
	members: {
		info: union([ModelProviderInfo, nul()]),
		models: arr(ModelInfo),
		refreshedAt: ModelsRefreshedAt,
		authorize: method(obj({}), RequestAuth),
	},
});

/** What a filter offers now. */
const FilterModels = modelFilterPlugin.local("models", {
	version: 1,
	params: { filter: ThingId },
	members: {
		source: union([ProviderId, nul()]),
		rule: FilterRule,
		info: union([ModelProviderInfo, nul()]),
		available: arr(ModelInfo),
		refreshedAt: ModelsRefreshedAt,
		rows: ModelRows,
		/** Model `model` as the source's kind defines it (`null`: not offered). */
		definition: method(obj({ model: ModelId }), unknown()),
	},
});

/** The model providers a person is let in on at a place. */
const MakerSources = modelFilterPlugin.local("maker-sources", {
	version: 1,
	params: { workspace: WorkspaceId, person: PersonId },
	members: { things: arr(ThingId) },
});

const NO_REFRESH: ModelsRefreshedAt = { kind: "none" };
const NO_RULE: FilterRule = { mode: "only", models: [] };

export default defineFacet((host, self) => {
	serveSource(host);
	serveModels(host);
	host.serve(MakerSources, ({ workspace, person }, object) => ({
		things: object.derive([givesTo(object, workspace, { kind: "person", person })], ([answers]) =>
			Object.entries(answers)
				.filter(([, answer]) => answer.implements === ModelProvider.name && answer.ticks.includes("read"))
				.map(([thing]) => thing as ThingId),
		),
	}));
	thingServer(host, ModelFilter, {
		policy: { restrict: {} },
		values: [Stored, PromptCacheValue],
		implement: ({ thing, self: object }) => {
			const stored = Stored.at(object, thing);
			const promptCache = PromptCacheValue.at(object, thing);
			const models = object.get(FilterModels, { filter: thing });
			return {
				rule: () => object.derive([models.rule], ([rule]) => rule),
				source: () => object.derive([models.source], ([source]) => source),
				available: () => object.derive([models.available], ([available]) => available),
				sourceInfo: () => object.derive([models.info], ([info]) => info),
				info: object.derive([models.info], ([info]): ModelProviderInfo => info ?? GONE),
				models: object.list("models", models.rows).value,
				modelsRefreshedAt: object.derive([models.refreshedAt], ([at]) => at),
				promptCache: promptCache.value,
				setPromptCache: (change, ctx) => setPromptCache(promptCache, change, ctx),
				setRule: async (rule, ctx) => {
					checkRule(rule);
					return stored.update((now) => (now === null ? now : { source: now.source, rule: distinct(rule) }), ctx);
				},
				authorize: async (_args, ctx) => {
					const source = models.source.value;
					if (source === null) throw refused("sourceGone");
					return (await ctx.get(FilterSource, { source })).authorize({}, ctx);
				},
				signInAgain: async () => {
					throw refused("signIn");
				},
				// Refreshing is the source's Manage: a filter's Admin may not hold it.
				refreshModels: async () => {
					throw refused("signIn");
				},
			};
		},
		making: async ({ thing, workspace, input, by }, ctx) => {
			const { source, mode, models } = input;
			checkRule({ mode, models });
			if (by.kind !== "person") throw refused("notHere");
			const { things } = await ctx.get(MakerSources, { workspace, person: by.person });
			if (!things.value.includes(source)) throw refused("notHere");
			const kind = await (await ctx.get(Things, {})).kindOf({ thing: source }, ctx);
			if (kind === ModelFilter.name) throw refused("noNesting");
			await Stored.start(thing, { source, rule: distinct({ mode, models }) }, ctx);
		},
	});
	self.contribute(ModelDefinitions, [
		{
			kind: ModelFilter.name,
			definition: async (filter, model, ctx) => {
				const found = await (await ctx.get(FilterModels, { filter })).definition({ model }, ctx);
				// Plain JSON, as the source's kind made it (`unknown` in the schema).
				return (found ?? undefined) as JsonValue | undefined;
			},
		},
	]);
});

/** Serves `FilterSource`. */
function serveSource(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(FilterSource, ({ source }, self) => {
		const runtime = self.registry(ServerRuntime);
		const asProvider = thingAs(self, ModelProvider);
		// The server is denied a thing removed or in an archived place, and let in again once it is back.
		const given = self.writable(false);
		self.open(
			async (context) => {
				const place = runtime.value.host.hold(ThingPlace, { thing: source }, context);
				try {
					const answered = Promise.withResolvers<void>();
					const seen = (state: RefState) => {
						if (state.kind === "live") given.set(true);
						else if (state.kind === "failed" && state.cause.kind === "denied") given.set(false);
						else return;
						answered.resolve();
					};
					const watch = await place.state.watch(context);
					seen(watch.value);
					watch.start(async (call) => {
						if (call.kind === "value") seen(call.value);
					});
					await awaitWithContext(answered.promise, context);
					return place;
				} catch (error) {
					place.release();
					throw error;
				}
			},
			(place) => place.release(),
		);
		/** The source, held as the server until `lifetime` ends. */
		const held = (lifetime: Context): Promise<InterfaceRef<typeof ModelProvider>> => {
			const ready = Promise.withResolvers<InterfaceRef<typeof ModelProvider>>();
			runtime.value.host
				.root(async (ctx) => {
					ready.resolve(await asProvider({ workspace: PI_WORKSPACE, thing: source }, ctx));
					await untilAborted(lifetime);
				}, lifetime)
				.catch((error: unknown) => ready.reject(error));
			return ready.promise;
		};
		/** Member `read` of the source, `none` while it isn't given. */
		const followed = <T, U>(
			read: (ref: InterfaceRef<typeof ModelProvider>) => Watchable<T>,
			map: (value: T) => U,
			none: U,
		) =>
			self.follow<boolean, U>(given, async (isGiven, observer, context) => {
				if (!isGiven) return { value: none, detach: () => {} };
				const { context: lifetime, cancel } = withCancel(context);
				try {
					const watch = await read(await held(lifetime)).watch(lifetime);
					watch.start(async (call) => {
						// Gone: `given` says so.
						if (call.kind === "failed" && isChordError(call.error, "forbidden")) return;
						observer.advance(call.kind === "value" ? { ...call, value: map(call.value) } : call, context);
					});
					void watch.closed.then((end) =>
						lifetime.abortSignal?.aborted === true ? undefined : observer.end(end),
					);
					return { value: map(watch.value), detach: cancel };
				} catch (error) {
					cancel();
					if (isChordError(error, "forbidden")) return { value: none, detach: () => {} };
					throw error;
				}
			});
		return {
			info: followed<ModelProviderInfo, ModelProviderInfo | null>(
				(ref) => ref.info,
				(info) => info,
				null,
			),
			models: followed(
				(ref) => ref.models,
				(models) => [...models.rows],
				[] as ModelInfo[],
			),
			refreshedAt: followed<ModelsRefreshedAt, ModelsRefreshedAt>(
				(ref) => ref.modelsRefreshedAt,
				(at) => at,
				NO_REFRESH,
			),
			authorize: async (_args, ctx) => {
				if (!given.value) throw refused("sourceGone");
				// As the server: the agent may use the filter, not its source.
				return runtime.value.host.root(async (root) => {
					const ref = await asProvider({ workspace: PI_WORKSPACE, thing: source }, root);
					if (ref.authorize === undefined) throw refused("sourceGone");
					return ref.authorize({}, root);
				}, ctx);
			},
		};
	});
}

/** Serves `FilterModels`. */
function serveModels(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(FilterModels, ({ filter }, self) => {
		// A model filter's id: only this kind's objects and definitions ask.
		const stored = Stored.at(self, filter as ModelFilterId);
		const runtime = self.registry(ServerRuntime);
		const definitions = self.registry(ModelDefinitions);
		// `follow` takes a writable. Read before the object goes live: a filter that listed no models at first would have a
		// session's model refused as not offered after a restart.
		const source = self.writable<ProviderId | null>(null);
		const read = (now: { readonly source: ProviderId } | null) => {
			if ((now?.source ?? null) !== source.value) source.set(now?.source ?? null);
		};
		self.open(
			async (context) => read(await until(stored.value, () => true, context)),
			() => {},
		);
		self.on(stored.value, async ({ value }) => read(value));
		const rule = self.derive([stored.value], ([now]) => now?.rule ?? NO_RULE);
		type Source = Reference<typeof FilterSource>;
		const ofSource = <T>(read: (ref: Source) => Watchable<T>, none: T) =>
			self.follow<ProviderId | null, T>(source, async (id, observer, context) => {
				if (id === null) return { value: none, detach: () => {} };
				const ref = runtime.value.host.hold(FilterSource, { source: id }, context);
				const watch = await read(ref).watch(context);
				watch.start(async (call) => observer.advance(call, context));
				return { value: watch.value, detach: () => ref.release() };
			});
		const info = ofSource<ModelProviderInfo | null>((ref) => ref.info, null);
		const available = ofSource<ModelInfo[]>((ref) => ref.models, []);
		return {
			source: self.derive([source], ([now]) => now),
			rule,
			info,
			available,
			refreshedAt: ofSource<ModelsRefreshedAt>((ref) => ref.refreshedAt, NO_REFRESH),
			rows: modelRows(
				self,
				self.derive([available, rule], ([all, now]) => all.filter(({ model }) => offers(now, model))),
			),
			definition: async ({ model }, ctx) => {
				const now = stored.value.value;
				if (now === null || !offers(now.rule, model)) return null;
				const kind = await (await ctx.get(Things, {})).kindOf({ thing: now.source }, ctx);
				if (kind === null || info.value === null) return null;
				const found = await definitions.value.get(kind)?.value.definition(now.source, model, ctx);
				if (found === undefined) return null;
				// The worker finds the source's request code by its kind. A definition is an object.
				return { ...(found as Record<string, JsonValue>), [ORIGIN]: kind };
			},
		};
	});
}

/** The login shown while the source is gone. */
const GONE: ModelProviderInfo = {
	providerType: "anarcher.model-filter" as ProviderTypeId,
	providerName: "Model filter",
	method: "oauth",
	status: "signInAgain",
	catalog: { kind: "listed" },
};

/** `rule` with each model once. */
function distinct(rule: FilterRule): FilterRule {
	return { mode: rule.mode, models: [...new Set(rule.models)] };
}

/** Refuses a rule picking nothing: an empty allowlist offers no model, an empty denylist filters nothing. */
function checkRule(rule: FilterRule): void {
	if (rule.models.length === 0) throw refused("pickModel");
}

/** A refusal in the plugin's words. */
function refused(key: "notHere" | "noNesting" | "pickModel" | "signIn" | "sourceGone") {
	return invalid("args", `model-filter: ${key}`, { message: messages.message(key) });
}
