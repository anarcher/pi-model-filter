// The filter on a real server with real session workers and the test model provider: what it offers for each mode, a
// session answering through it while its source is disabled there, changes to the rule, and who may make one.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	idOf,
	type PiRoamPrincipal,
	type SessionId,
	sessionOf,
	ThingsList,
	until,
	uuidv7,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { type ProviderId, SessionModels } from "@earendil-works/pi-roam/v1/providers";
import { makeThing, makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, AgentKind, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	ids,
	owner as machineOwner,
	type PagePerson,
	person,
	TEST_MODEL_PROVIDER,
	type TestServer,
	testHarness,
	testModelProvider,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import type { ConversationView } from "@earendil-works/pi-roam/v1/web";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { type FilterRule, ModelFilter, type ModelFilterId } from "../contract.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const FAUX = ids.model("faux-1");
const THINKING = ids.model("faux-thinking");

let t: TestServer;
let folder: string;
let owner: PagePerson;
let pi: WorkspaceId;
let project: WorkspaceId;
let source: ProviderId;

beforeEach(async () => {
	folder = await mkdtemp(join(tmpdir(), "model-filter-"));
	t = await testServer({ plugins: [ROOT, TEST_MODEL_PROVIDER] }, context);
	owner = await machineOwner(t, context);
	await asServer(async (ctx) => {
		const things = await ctx.get(Things, {});
		pi = await things.pi({}, ctx);
		const input = { folder: ids.folder(folder) };
		project = (await makeWorkspace(things, Project, { workspace: pi, name: "P", input, by: by(owner) }, ctx))
			.workspace;
	});
	source = await testModelProvider(t, { workspace: pi, by: owner, script: ["Hello."] }, context);
});

afterEach(async () => {
	await t?.close(context);
	await rm(folder, { recursive: true, force: true });
});

it("offers only the picked models, or all but them, and follows a change", async () => {
	const filter = await makeFilter({ mode: "only", models: [FAUX] });
	await offered(filter, ["faux-1"]);
	await setRule(filter, { mode: "except", models: [FAUX] });
	await offered(filter, ["faux-thinking"]);
	await assert.rejects(setRule(filter, { mode: "only", models: [] }));
	await offered(filter, ["faux-thinking"]);
});

it("answers through the source's sign-in while the source is disabled in the project", async () => {
	const filter = await makeFilter({ mode: "only", models: [FAUX] });
	await hideSource();
	await untilRows((rows) => rows.length === 1 && rows[0]?.provider === filter);
	const session = await sessionWith(filter);
	assert.equal(await answerOf(session), "Hello.");
});

it("keeps its rule and answers after the server restarted", async () => {
	const filter = await makeFilter({ mode: "except", models: [THINKING] });
	await hideSource();
	const session = await sessionWith(filter);
	t = await t.restart(context);
	await offered(filter, ["faux-1"]);
	assert.equal(await answerOf(session), "Hello.");
});

it("is read by an agent with Admin, and by no other", async () => {
	const filter = await makeFilter({ mode: "except", models: [THINKING] });
	const h = await testHarness(t, { plugins: [ROOT] }, context);
	try {
		const read = async () => {
			const code = `return await tools.anarcher__model_filter__provider__config({ filter: "${filter}" });`;
			h.respond([
				fauxAssistantMessage([fauxToolCall("codemode", { code })], { stopReason: "toolUse" }),
				fauxAssistantMessage([fauxText("Done.")]),
			]);
			await h.ask("Read it.", context);
			return h.results().at(-1)!.text;
		};
		assert.doesNotMatch(await read(), /faux-thinking/);
		await as(owner, async (ctx) => {
			const here = await ctx.get(Workspace, { workspace: project });
			const party = { kind: "agent", session: sessionOf(h.workspace) } as const;
			await here.setRole!({ party, role: "admin" }, ctx);
		});
		const text = await read();
		assert.deepEqual(JSON.parse(text.slice(text.indexOf("{"))), { source, mode: "except", models: [THINKING] });
	} finally {
		await h.close(context);
	}
});

it("refuses a filter of a filter, and one whose maker can't use the source there", async () => {
	const filter = await makeFilter({ mode: "only", models: [FAUX] });
	await assert.rejects(makeFilter({ mode: "only", models: [FAUX] }, filter as unknown as ProviderId));
	const ann = await person(t, { name: "Ann" }, context);
	await assert.rejects(makeFilter({ mode: "only", models: [FAUX] }, source, ann));
	await hideSource();
	await assert.rejects(makeFilter({ mode: "only", models: [THINKING] }));
});

function by(who: PagePerson) {
	return { kind: "person", person: who.person } as const;
}

function makeFilter(rule: FilterRule, of: ProviderId = source, who: PagePerson = owner): Promise<ModelFilterId> {
	return asServer(async (ctx) => {
		const things = await ctx.get(Things, {});
		const input = { source: of, ...rule };
		return (await makeThing(things, ModelFilter, { workspace: project, name: "F", input, by: by(who) }, ctx)).thing;
	});
}

function setRule(filter: ModelFilterId, rule: FilterRule) {
	return as(owner, async (ctx) => {
		const held = await ctx.get(ModelFilter.contract, { workspace: project, thing: filter });
		await withTicks(held, "filter")!.setRule(rule, ctx);
	});
}

function hideSource() {
	return as(owner, async (ctx) => {
		const here = await ctx.get(Workspace, { workspace: project });
		await withTicks(here, "hide")!.hideThing({ thing: source, shown: false }, ctx);
	});
}

type Rows = readonly { readonly provider: ProviderId; readonly models: readonly { readonly model: string }[] }[];

/** Waits until the models a new session in the project may use are as `want` says. */
function untilRows(want: (rows: Rows) => boolean): Promise<void> {
	return asServer(async (ctx) => {
		const models = await ctx.get(SessionModels, { workspace: project, agents: "new" });
		const limit = Date.now() + 10_000;
		let rows: Rows = [];
		while (Date.now() < limit) {
			rows = models.complete.value ? await models.list!({}, ctx) : [];
			if (want(rows)) return;
			await new Promise((done) => setTimeout(done, 50));
		}
		assert.fail(`offered: ${JSON.stringify(rows)}`);
	});
}

function offered(filter: ModelFilterId, want: readonly string[]) {
	return untilRows((rows) => {
		const now = rows.find(({ provider }) => provider === filter)?.models.map(({ model }) => model);
		return JSON.stringify(now) === JSON.stringify(want);
	});
}

function sessionWith(filter: ModelFilterId): Promise<SessionId> {
	return asServer(async (ctx) => {
		const things = await ctx.get(Things, {});
		const input = { model: { provider: filter, model: FAUX, thinking: "off" } } as const;
		const made = await makeWorkspace(
			things,
			SessionWorkspace,
			{ workspace: project, name: "S", input, by: by(owner) },
			ctx,
		);
		return sessionOf(made.workspace);
	});
}

/** Sends "Go." in `session` and answers what the agent said. */
function answerOf(session: SessionId): Promise<string | undefined> {
	return as(owner, async (ctx) => {
		const things = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
		const [row] = (await until(things.list, (list) => list.rows.length > 0, within("the agent", ctx))).rows;
		const agent = await ctx.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, row!)! });
		const main = (await until(agent.main, (key) => key !== null, within("the main conversation", ctx)))!;
		const feed = await ctx.get(AgentConversation, { session, conversation: main });
		await withTicks(feed, "send")!.submit({ parts: ["Go."], whenBusy: "steer", requestId: uuidv7() }, ctx);
		const read = withTicks(feed, "read")!;
		const said = (view: unknown) => {
			const entry = (view as ConversationView | null)?.entries.find(({ kind }) => kind === "pi.assistant");
			const message = entry?.model?.[0];
			if (message?.role !== "assistant") return undefined;
			return message.errorMessage ?? message.content.map((part) => (part.type === "text" ? part.text : "")).join("");
		};
		return said(await until(read.view, (view) => said(view) !== undefined, within("the answer", ctx)));
	});
}

function asServer<T>(fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
	return t.host.root(fn, context);
}

async function as<T>(who: PagePerson, fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
	return (await t.client(who, context)).root(fn, context);
}
