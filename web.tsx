// The model filter on the page: its make form (a provider, a mode, the picked models) and its Settings.
import { Stack, Text } from "@earendil-works/elanor-react";
import { defineFacet, type InputOf, Translations } from "@earendil-works/pi-roam/v1";
import { type ModelId, type ModelInfo, ModelProvider, type ProviderId } from "@earendil-works/pi-roam/v1/providers";
import {
	CheckRow,
	ErrorLine,
	type MakeProps,
	PickRow,
	RowList,
	SearchField,
	type ThingSettingsProps,
	thingPage,
	useAction,
	useMakeState,
	useMessages,
	useThings,
} from "@earendil-works/pi-roam/v1/web";
import { ModelsRow, PromptCacheSettings, useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { useState } from "react";
import { type FilterMode, type FilterRule, ModelFilter } from "./contract.ts";
import { FilterIcon } from "./filter-icon.tsx";
import { messages } from "./messages.ts";

const STATUS_READ = ["info"] as const;
const SETTINGS_READ = ["info", "models", "promptCache", "rule", "available", "sourceInfo"] as const;

export default defineFacet((_host, self) => {
	thingPage(self, ModelFilter, {
		title: messages.message("kindTitle"),
		icon: FilterIcon,
		views: [],
		make: { component: MakeFilter },
		settings: { component: FilterSettings, read: SETTINGS_READ },
		status: { component: FilterStatus, read: STATUS_READ },
	});
	self.contribute(Translations, messages.translations);
});

/** The mode and the models to pick, over every model of a provider. */
function RuleRows({
	rule,
	available,
	onChange,
}: {
	readonly rule: FilterRule;
	readonly available: readonly ModelInfo[];
	readonly onChange: ((rule: FilterRule) => void) | undefined;
}) {
	const { t } = useMessages(messages);
	const [query, setQuery] = useState("");
	const words = query.toLowerCase().split(/\s+/).filter(Boolean);
	const shown = available.filter(({ model, name }) =>
		words.every((word) => `${name} ${model}`.toLowerCase().includes(word)),
	);
	const toggle = (model: ModelId, picked: boolean) =>
		onChange?.({
			mode: rule.mode,
			models: picked ? [...rule.models, model] : rule.models.filter((one) => one !== model),
		});
	return (
		<Stack align="stretch" gap="small">
			<RowList>
				<PickRow<FilterMode>
					label={t("mode")}
					options={[
						{ value: "only", label: t("only") },
						{ value: "except", label: t("except") },
					]}
					presentation="dropdown"
					value={rule.mode}
					{...(onChange === undefined ? {} : { onPick: (mode: FilterMode) => onChange({ ...rule, mode }) })}
				/>
			</RowList>
			<SearchField autoFocus={false} onChange={setQuery} placeholder={t("search")} value={query} />
			<RowList>
				{shown.map(({ model, name }) => (
					<CheckRow
						key={model}
						checked={rule.models.includes(model)}
						data={{ "data-model-filter-model": model }}
						description={model}
						label={name}
						{...(onChange === undefined ? {} : { onChange: (picked: boolean) => toggle(model, picked) })}
					/>
				))}
			</RowList>
		</Stack>
	);
}

/** The make form. */
function MakeFilter({ workspace, blocked, onState, prefill }: MakeProps<InputOf<typeof ModelFilter>>) {
	const { t } = useMessages(messages);
	const offered = useSessionModels(workspace, "new");
	const things = useThings(workspace, { kind: ModelProvider });
	const [chosen, setChosen] = useState<ProviderId | undefined>(prefill?.source);
	const [rule, setRule] = useState<FilterRule>({ mode: prefill?.mode ?? "only", models: prefill?.models ?? [] });
	const filters = new Set<string>(
		things.kind === "ready"
			? things.rows.filter(({ kind }) => kind === ModelFilter.name).map(({ thing }) => thing)
			: [],
	);
	const ready = offered.kind === "ready" && things.kind === "ready";
	const sources = ready ? offered.rows.filter(({ provider }) => !filters.has(provider)) : [];
	const source = sources.find(({ provider }) => provider === chosen);
	const sourceId = source?.provider;
	const sourceName = source?.name;
	useMakeState(onState, () => {
		if (sourceId === undefined) return { kind: "missing", line: t("pickSource") };
		if (rule.models.length === 0) return { kind: "missing", line: t("pickModel") };
		return { kind: "ready", input: { source: sourceId, ...rule }, name: `${sourceName} (+-)` };
	}, [sourceId, sourceName, rule, t]);
	if (!ready) {
		if (offered.kind === "failed") return <ErrorLine text={offered.error} />;
		return <Text>{offered.kind === "unavailable" ? offered.why : t("loading")}</Text>;
	}
	if (sources.length === 0) return <Text>{t("noSource")}</Text>;
	return (
		<div inert={blocked}>
			<Stack align="stretch" gap="small">
				<RowList>
					<PickRow<string>
						label={t("source")}
						onPick={(picked) => {
							setChosen(sources.find(({ provider }) => provider === picked)?.provider);
							setRule((now) => ({ ...now, models: [] }));
						}}
						options={sources.map(({ provider, name }) => ({ value: provider, label: name }))}
						placeholder={t("pickSource")}
						presentation="dropdown"
						value={chosen ?? ""}
					/>
				</RowList>
				{source === undefined ? null : <RuleRows available={source.models} onChange={setRule} rule={rule} />}
			</Stack>
		</div>
	);
}

/** The status line: whether the source's sign-in works. */
function FilterStatus({ held }: ThingSettingsProps<typeof ModelFilter, typeof STATUS_READ>) {
	const { t } = useMessages(messages);
	return <Text>{t(held.data.info.status === "signedIn" ? "signedIn" : "signInAgain")}</Text>;
}

/** The Settings part: each change saved at once. */
function FilterSettings({ thing, held, readOnly }: ThingSettingsProps<typeof ModelFilter, typeof SETTINGS_READ>) {
	const { t } = useMessages(messages);
	const { info, models, promptCache, rule, available, sourceInfo } = held.data;
	const setRule = readOnly ? undefined : held.can.filter?.setRule;
	const saving = useAction(held.can.filter);
	return (
		<Stack align="stretch" gap="small">
			{sourceInfo === null ? <Text>{t("sourceGone")}</Text> : null}
			<RowList>
				<ModelsRow models={models.rows} providerName={info.providerName} />
			</RowList>
			<RuleRows
				available={available}
				onChange={
					setRule === undefined || saving.pending
						? undefined
						: (next) => void saving.run((ctx) => setRule(next, ctx))
				}
				rule={rule}
			/>
			<ErrorLine text={saving.error} />
			<PromptCacheSettings
				promptCache={promptCache}
				provider={thing}
				set={readOnly ? undefined : held.can.manage?.setPromptCache}
			/>
		</Stack>
	);
}
