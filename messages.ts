// The plugin's texts people read.
import { modelFilterPlugin } from "./plugin.ts";

export const messages = modelFilterPlugin.messages({
	en: {
		kindTitle: "Model filter",
		tickSee: "See the filter",
		tickInspect: "Read the filter",
		tickFilter: "Change the filter",
		source: "Provider",
		mode: "Show",
		only: "Only picked models",
		except: "All but picked models",
		search: "Search models",
		loading: "Loading the providers…",
		noSource:
			"No model provider reaches this place. Enable one here first; you can disable it again after making the filter.",
		pickSource: "Choose a provider.",
		pickModel: "Pick at least one model.",
		notHere: "You can't use this provider here.",
		noNesting: "A model filter can't filter another model filter.",
		sourceGone: "This filter's provider is gone.",
		signIn: "Sign in on the provider this filter uses.",
		signedIn: "Uses the provider's sign-in",
		signInAgain: "The provider must be signed in again",
	},
	ko: {
		kindTitle: "모델 필터",
		tickSee: "필터 보기",
		tickInspect: "필터 읽기",
		tickFilter: "필터 바꾸기",
		source: "제공자",
		mode: "보여줄 모델",
		only: "고른 모델만",
		except: "고른 모델만 빼고 전부",
		search: "모델 검색",
		loading: "제공자를 불러오는 중…",
		noSource:
			"여기서 쓸 수 있는 모델 제공자가 없습니다. 먼저 하나를 사용 설정하세요. 필터를 만든 뒤에는 다시 꺼도 됩니다.",
		pickSource: "제공자를 고르세요.",
		pickModel: "모델을 하나 이상 고르세요.",
		notHere: "여기서는 이 제공자를 쓸 수 없습니다.",
		noNesting: "모델 필터에 다시 모델 필터를 걸 수 없습니다.",
		sourceGone: "이 필터가 쓰던 제공자가 없어졌습니다.",
		signIn: "이 필터가 쓰는 제공자에서 로그인하세요.",
		signedIn: "제공자의 로그인을 사용합니다",
		signInAgain: "제공자에서 다시 로그인해야 합니다",
	},
});
