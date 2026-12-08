/* eslint-disable @typescript-eslint/ban-ts-comment -- compiled-JSX settings page, typed loosely on purpose */
// @ts-nocheck
import * as hostApi from "@/lib/host/api";
import { useEffect, useState } from "react";
import { jsx, jsxs } from "react/jsx-runtime";
import { useBrain } from "@/lib/brain/store";
import type { BrainPrefs, RamGb } from "@/lib/brain/types";
import { probeModel } from "@/lib/desk/llm";
import { adviseModels, type ModelAdvice, LMSTUDIO_URL, OLLAMA_URL, PREFERRED_MODEL } from "@/lib/desk/model-advice";
import { canManageHost, isRemote, isTrustedDevice } from "@/lib/host/mode";
import { joinAddress } from "@/lib/host/join";
import { AiControls } from "@/components/desk/ai-controls";
import { applyBriefHomeOrder, briefLayout, DEFAULT_PREFS, defaultBriefSections } from "@/lib/desk/defaults";
import { useDesk } from "@/lib/desk/store";
import { addSource, addTopic } from "@/lib/desk/list-edit";
import { HudPager, usePager } from "@/components/hud/pager";
import type { AccentName, Density, HomeBlock, SummaryLength, Tone } from "@/lib/desk/types";
import { DARK_THEMES, LIGHT_THEMES, THEME_COLOR, type FontName, type Glass, type Ink, type Shade, liftTheme } from "@/lib/desk/theme";
import { Button, Chip, Panel, TextArea, TextInput } from "@/components/desk/ui";
import { Section, SectionStack } from "@/components/desk/sections";
import { XAccountPanel } from "@/components/desk/x-account";
import { xLinkKicker } from "@/lib/desk/x";
import { MarketSourcesPanel } from "@/components/desk/market-sources-panel";
import { HazardSourcesPanel } from "@/components/desk/hazard-sources-panel";
import { AiProvidersPanel } from "@/components/desk/ai-providers-panel";
import { useNavLanding } from "@/components/hud/use-nav-landing";
import { refreshAiRoute } from "@/lib/desk/ai-route";
import { LayersPanel } from "@/components/hud/layers-panel";
import { HudOptBox } from "@/components/hud/controls";

const PRESETS = [
  { label: "Ollama", url: OLLAMA_URL, model: PREFERRED_MODEL },
  { label: "LM Studio", url: LMSTUDIO_URL, model: "local-model" },
];

export function Settings() {
	const prefs = useDesk((s) => s.prefs);
	const xAccount = useDesk((s) => s.xAccount);
	const patchPrefs = useDesk((s) => s.patchPrefs);
	const theme = useDesk((s) => s.appearance);
	const setAppearance = useDesk((s) => s.setAppearance);
	const darkTheme = useDesk((s) => s.darkTheme);
	const lightTheme = useDesk((s) => s.lightTheme);
	const setDarkTheme = useDesk((s) => s.setDarkTheme);
	const setLightTheme = useDesk((s) => s.setLightTheme);
	const font = useDesk((s) => s.font);
	const setFont = useDesk((s) => s.setFont);
	const ink = useDesk((s) => s.ink);
	const setInk = useDesk((s) => s.setInk);
	const shade = useDesk((s) => s.shade);
	const setShade = useDesk((s) => s.setShade);
	const glass = useDesk((s) => s.glass);
	const setGlass = useDesk((s) => s.setGlass);
	const model = useDesk((s) => s.model);
	const setModel = useDesk((s) => s.setModel);
	const exportSnapshot = useDesk((s) => s.exportSnapshot);
	const importSnapshot = useDesk((s) => s.importSnapshot);
	const exportSettings = useDesk((s) => s.exportSettings);
	const importSettings = useDesk((s) => s.importSettings);
	const clearXAccount = useDesk((s) => s.clearXAccount);
	const [topic, setTopic] = useState("");
	const [sourceName, setSourceName] = useState("");
	const [sourceUrl, setSourceUrl] = useState("");
	const [sourceError, setSourceError] = useState(null);
	const [topicError, setTopicError] = useState(null);
	const topicPager = usePager(prefs.topics);
	const sourcePager = usePager(prefs.sources);
	const [importError, setImportError] = useState(null);
	const [importNote, setImportNote] = useState(null);
	const [checking, setChecking] = useState(false);
	const [advice, setAdvice] = useState(null);
	const remote = isRemote();
	// The model endpoint is a host power: the host computer or a trusted device can change it.
	const lockEndpoint = !canManageHost();
	useNavLanding("settings", () => ({ key: "settings:model" }));
	async function check() {
		setChecking(true);
		setAdvice(null);
		setModel({
			state: "checking",
			detail: "Checking the address you set…",
			checkedAt: null,
			models: model.models
		});
		const result = remote ? await hostApi.probeOnHost() : await probeModel(prefs.llmBaseUrl);
		setModel({
			state: result.ok ? "online" : "offline",
			detail: result.detail,
			checkedAt: Date.now(),
			models: result.models
		});
		void refreshAiRoute(true);
		try {
			const { hostMachine } = hostApi;
			const machine = await hostMachine();
			setAdvice(adviseModels(machine, result.models));
		} catch {
			setAdvice(null);
		}
		setChecking(false);
	}
	function download(filename, payload) {
		const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
		const href = URL.createObjectURL(blob);
		const link = document.createElement("a");
		link.href = href;
		link.download = filename;
		link.click();
		URL.revokeObjectURL(href);
	}
	function downloadSettings() {
		download("nuzehub-settings.json", {
			...exportSettings(),
			brain: useBrain.getState().prefs
		});
	}
	function applyFile(text, mode) {
		setImportNote(null);
		let raw;
		try {
			raw = JSON.parse(text);
		} catch {
			setImportError("That file was not valid JSON.");
			return;
		}
		if (mode === "settings") {
			const error = importSettings(raw);
			setImportError(error);
			if (error) return;
			if (raw && typeof raw === "object" && "brain" in raw) useBrain.getState().setPrefs(readBrainPrefs(raw.brain));
			setImportNote("Settings imported. Tasks, the calendar, ideas, and notes were left as they are.");
			return;
		}
		const error = importSnapshot(raw);
		setImportError(error);
		if (!error) setImportNote("Profile imported.");
	}
	function resetAppearance() {
		setAppearance("dark");
		setDarkTheme("hud");
		setLightTheme("primer");
		setFont("system");
		setInk("theme");
		setShade("flat");
		setGlass("solid");
		patchPrefs({
			accent: DEFAULT_PREFS.accent,
			density: DEFAULT_PREFS.density,
			displayName: ""
		});
	}
	function resetModel() {
		patchPrefs({
			llmBaseUrl: DEFAULT_PREFS.llmBaseUrl,
			llmModel: DEFAULT_PREFS.llmModel,
			llmTimeoutSec: DEFAULT_PREFS.llmTimeoutSec
		});
	}
	function resetTopics() {
		patchPrefs({
			topics: DEFAULT_PREFS.topics.map((item) => ({ ...item })),
			topicCatalog: DEFAULT_PREFS.topicCatalog
		});
	}
	function resetSources() {
		patchPrefs({
			sources: DEFAULT_PREFS.sources.map((item) => ({ ...item })),
			briefSourceIds: [...DEFAULT_PREFS.briefSourceIds ?? []],
			sourceCatalog: DEFAULT_PREFS.sourceCatalog
		});
	}
	function resetVoice() {
		patchPrefs({
			tone: DEFAULT_PREFS.tone,
			summaryLength: DEFAULT_PREFS.summaryLength,
			liveSearch: DEFAULT_PREFS.liveSearch,
			focalNote: ""
		});
	}
	function resetBriefLayout() {
		patchPrefs({
			widgets: { ...DEFAULT_PREFS.widgets },
			homeOrder: [...DEFAULT_PREFS.homeOrder],
			sectionOrder: {
				...prefs.sectionOrder ?? {},
				brief: defaultBriefSections(DEFAULT_PREFS.homeOrder)
			}
		});
	}
	const listed = model.models;
	const modelOptions = listed.includes(prefs.llmModel) || !prefs.llmModel.trim() ? listed : [prefs.llmModel, ...listed];
	return /* @__PURE__ */ jsxs("div", {
		className: "grid gap-4",
		children: [/* @__PURE__ */ jsxs("div", { children: [/* @__PURE__ */ jsx("p", {
			className: "text-xs font-medium tracking-widest text-muted uppercase",
			children: "On this device"
		}), /* @__PURE__ */ jsx("h1", {
			className: "text-2xl font-semibold tracking-tight",
			children: "Settings"
		})] }), /* @__PURE__ */ jsxs(SectionStack, {
			page: "settings",
			reorder: false,
			children: [
				/* @__PURE__ */ jsx(Section, {
					id: "appearance",
					label: "Appearance",
					children: /* @__PURE__ */ jsxs(Panel, {
						title: "Appearance",
						kicker: "Theme and type",
						action: /* @__PURE__ */ jsx(ResetLink, { onClick: resetAppearance }),
						children: [
							/* @__PURE__ */ jsx("p", {
								className: "mb-3 text-sm text-muted",
								children: "God\u2019s Eye HUD is the default dark theme: glass panels around the live globe, mono telemetry, tabular digits. GitHub Dark, Neon, and the other themes stay one click away, and Match Mac follows the system. Accent, density, and type sit on top of any theme."
							}),
							/* @__PURE__ */ jsx("p", {
								className: "mb-2 text-xs font-medium tracking-widest text-muted uppercase",
								children: "Mode"
							}),
							/* @__PURE__ */ jsxs("div", {
								className: "flex flex-wrap gap-2",
								children: [
									/* @__PURE__ */ jsx(Chip, {
										active: theme === "system",
										onClick: () => setAppearance("system"),
										children: "Match Mac"
									}),
									/* @__PURE__ */ jsx(Chip, {
										active: theme === "dark",
										onClick: () => setAppearance("dark"),
										children: "Dark"
									}),
									/* @__PURE__ */ jsx(Chip, {
										active: theme === "light",
										onClick: () => setAppearance("light"),
										children: "Light"
									})
								]
							}),
							/* @__PURE__ */ jsx("p", {
								className: "mt-4 mb-2 text-xs font-medium tracking-widest text-muted uppercase",
								children: "Dark theme"
							}),
							/* @__PURE__ */ jsx("div", {
								className: "flex flex-wrap gap-x-1 gap-y-0.5",
								role: "radiogroup",
								"aria-label": "Dark theme",
								children: DARK_THEMES.map((item) => /* @__PURE__ */ jsx(Swatch, {
									label: item.label,
									color: THEME_COLOR[item.id],
									active: liftTheme(darkTheme) === item.id && theme === "dark",
									onClick: () => {
										setDarkTheme(item.id);
										setAppearance("dark");
									}
								}, item.id))
							}),
							/* @__PURE__ */ jsx("p", {
								className: "mt-4 mb-2 text-xs font-medium tracking-widest text-muted uppercase",
								children: "Light theme"
							}),
							/* @__PURE__ */ jsx("div", {
								className: "flex flex-wrap gap-x-1 gap-y-0.5",
								role: "radiogroup",
								"aria-label": "Light theme",
								children: LIGHT_THEMES.map((item) => /* @__PURE__ */ jsx(Swatch, {
									label: item.label,
									color: THEME_COLOR[item.id],
									active: lightTheme === item.id && theme === "light",
									onClick: () => {
										setLightTheme(item.id);
										setAppearance("light");
									}
								}, item.id))
							}),
							/* @__PURE__ */ jsx("p", {
								className: "mt-4 mb-2 text-xs font-medium tracking-widest text-muted uppercase",
								children: "Accent"
							}),
							/* @__PURE__ */ jsx("div", {
								className: "flex flex-wrap gap-2",
								children: [
									["theme", "Theme"],
									["blue", "Blue"],
									["green", "Green"],
									["purple", "Purple"],
									["orange", "Orange"],
									["pink", "Pink"]
								].map(([id, label]) => /* @__PURE__ */ jsx(Chip, {
									active: prefs.accent === id,
									onClick: () => patchPrefs({ accent: id }),
									children: label
								}, id))
							}),
							/* @__PURE__ */ jsx("p", {
								className: "mt-4 mb-2 text-xs font-medium tracking-widest text-muted uppercase",
								children: "Density"
							}),
							/* @__PURE__ */ jsx("div", {
								className: "flex flex-wrap gap-2",
								children: [["comfortable", "Comfortable"], ["compact", "Compact"]].map(([id, label]) => /* @__PURE__ */ jsx(Chip, {
									active: prefs.density === id,
									onClick: () => patchPrefs({ density: id }),
									children: label
								}, id))
							}),
							/* @__PURE__ */ jsx("label", {
								className: "mt-4 block text-sm text-muted",
								htmlFor: "display-name",
								children: "Display name, used on the brief"
							}),
							/* @__PURE__ */ jsx(TextInput, {
								id: "display-name",
								value: prefs.displayName,
								onChange: (event) => patchPrefs({ displayName: event.target.value }),
								className: "mt-2",
								placeholder: "Optional"
							}),
							/* @__PURE__ */ jsx("p", {
								className: "mt-4 mb-2 text-xs font-medium tracking-widest text-muted uppercase",
								children: "Font"
							}),
							/* @__PURE__ */ jsx("div", {
								className: "flex flex-wrap gap-2",
								children: [
									["sans", "Sans"],
									["serif", "Serif"],
									["system", "System"],
									["mono", "Mono"]
								].map(([id, label]) => /* @__PURE__ */ jsx(Chip, {
									active: font === id,
									onClick: () => setFont(id),
									children: label
								}, id))
							}),
							/* @__PURE__ */ jsx("p", {
								className: "mt-4 mb-2 text-xs font-medium tracking-widest text-muted uppercase",
								children: "Type color"
							}),
							/* @__PURE__ */ jsx("div", {
								className: "flex flex-wrap gap-2",
								children: [
									["theme", "Theme"],
									["soft", "Soft"],
									["high", "High"]
								].map(([id, label]) => /* @__PURE__ */ jsx(Chip, {
									active: ink === id,
									onClick: () => setInk(id),
									children: label
								}, id))
							}),
							/* @__PURE__ */ jsx("p", {
								className: "mt-4 mb-2 text-xs font-medium tracking-widest text-muted uppercase",
								children: "Shading"
							}),
							/* @__PURE__ */ jsx("div", {
								className: "flex flex-wrap gap-2",
								children: [
									["flat", "Flat"],
									["soft", "Soft"],
									["deep", "Deep"]
								].map(([id, label]) => /* @__PURE__ */ jsx(Chip, {
									active: shade === id,
									onClick: () => setShade(id),
									children: label
								}, id))
							}),
							/* @__PURE__ */ jsx("p", {
								className: "mt-4 mb-2 text-xs font-medium tracking-widest text-muted uppercase",
								children: "Transparency"
							}),
							/* @__PURE__ */ jsx("div", {
								className: "flex flex-wrap gap-2",
								children: [
									["solid", "Solid"],
									["frosted", "Frosted"],
									["clear", "Clear"]
								].map(([id, label]) => /* @__PURE__ */ jsx(Chip, {
									active: glass === id,
									onClick: () => setGlass(id),
									children: label
								}, id))
							})
						]
					})
				}),
				/* @__PURE__ */ jsx(Section, {
					id: "x",
					label: "X account",
					children: /* @__PURE__ */ jsx(Panel, {
						title: "X account",
						kicker: xLinkKicker(xAccount),
						action: /* @__PURE__ */ jsx(ResetLink, { onClick: clearXAccount }),
						children: /* @__PURE__ */ jsx(XAccountPanel, {})
					})
				}),
				/* @__PURE__ */ jsx(Section, {
					id: "globe",
					label: "Globe",
					children: /* @__PURE__ */ jsx(Panel, {
						title: "Globe layers",
						kicker: "Ops and Map",
						children: /* @__PURE__ */ jsxs("div", {
							className: "max-w-xl",
							children: [
								/* @__PURE__ */ jsx("p", {
									className: "mb-3 text-sm text-muted",
									children: "What the globe draws behind the panels. Photo uses the bundled NASA imagery; Tactical is a darker dot-matrix earth; Flat is the 2D map and uses the least GPU. Keys 1-8, Q, R and P work on Ops and Map."
								}),
								/* @__PURE__ */ jsx(LayersPanel, {})
							]
						})
					})
				}),
				/* @__PURE__ */ jsx(Section, {
					id: "model",
					label: "AI model",
					navTarget: "settings:model",
					children: /* @__PURE__ */ jsxs(Panel, {
						title: "AI model",
						kicker: "Local first · cloud only if you opt in",
						action: /* @__PURE__ */ jsx(ResetLink, { onClick: resetModel }),
						children: [
							/* @__PURE__ */ jsx("p", {
								className: "mb-3 text-sm text-muted",
								children: remote ? lockEndpoint ? "This browser asks the host computer to call the model. The address below is the one saved there, and only that computer or a trusted device can change it." : "This trusted device asks the host computer to call the model. The address below is the one saved there: 127.0.0.1 means the host computer, not this device." : "Briefs, explanations, chat and drafts use a local engine first: Ollama, then LM Studio. A remote session asks this server to call that model, so the browser does not talk to it directly. The endpoint below only accepts a model server on your own machine; Grok, ChatGPT and Claude are separate opt-in fallbacks under Cloud providers."
							}),
							/* @__PURE__ */ jsx("h3", {
								className: "hud-label mb-2 text-accent",
								children: "Local engines · always first"
							}),
							lockEndpoint ? null : /* @__PURE__ */ jsx("div", {
								className: "mb-3 flex flex-wrap gap-2",
								children: PRESETS.map((preset) => /* @__PURE__ */ jsx(Chip, {
									active: prefs.llmBaseUrl === preset.url,
									onClick: () => {
										patchPrefs({
											llmBaseUrl: preset.url,
											llmModel: preset.model
										});
										setModel({
											...model,
											models: []
										});
									},
									children: preset.label
								}, preset.label))
							}),
							/* @__PURE__ */ jsxs("div", {
								className: "grid gap-2",
								children: [
									/* @__PURE__ */ jsx("label", {
										className: "text-sm text-muted",
										htmlFor: "llm-url",
										children: "Endpoint"
									}),
									/* @__PURE__ */ jsx(TextInput, {
										id: "llm-url",
										value: prefs.llmBaseUrl,
										readOnly: lockEndpoint,
										onChange: (event) => {
											if (lockEndpoint) return;
											patchPrefs({ llmBaseUrl: event.target.value });
											if (model.models.length) setModel({
												...model,
												models: []
											});
										},
										spellCheck: false
									}),
									/* @__PURE__ */ jsx("label", {
										className: "text-sm text-muted",
										htmlFor: "llm-model",
										children: "Local model"
									}),
									listed.length > 0 ? /* @__PURE__ */ jsx("select", {
										id: "llm-model",
										value: prefs.llmModel,
										onChange: (event) => patchPrefs({ llmModel: event.target.value }),
										className: "hud-input hud-input--select w-full",
										children: modelOptions.map((name) => /* @__PURE__ */ jsx("option", {
											value: name,
											children: listed.includes(name) ? name : `${name} (not listed)`
										}, name))
									}) : /* @__PURE__ */ jsx(TextInput, {
										id: "llm-model",
										value: prefs.llmModel,
										onChange: (event) => patchPrefs({ llmModel: event.target.value }),
										spellCheck: false,
										placeholder: "Check model to load the list"
									}),
									/* @__PURE__ */ jsx("p", {
										className: "text-sm text-muted",
										children: listed.length ? "Choose a model from the last check. Changing the endpoint clears this list." : "Press Check model to fill the list from this endpoint. Until then, type the name."
									}),
									/* @__PURE__ */ jsx("p", {
										className: "mt-2 text-xs font-medium tracking-widest text-muted uppercase",
										children: "Wait for a reply"
									}),
									/* @__PURE__ */ jsx("div", {
										className: "flex flex-wrap gap-2",
										children: [
											[180, "3 min"],
											[300, "5 min"],
											[600, "10 min"]
										].map(([sec, label]) => /* @__PURE__ */ jsx(Chip, {
											active: (prefs.llmTimeoutSec || 180) === sec,
											onClick: () => patchPrefs({ llmTimeoutSec: sec }),
											children: label
										}, sec))
									}),
									/* @__PURE__ */ jsx("p", {
										className: "text-sm text-muted",
										children: "The brief streams as the model writes. A long brief can keep writing past a few minutes, so use 10 min when the model is slow to start."
									})
								]
							}),
							/* @__PURE__ */ jsxs("div", {
								className: "mt-3 flex flex-wrap items-center gap-3",
								children: [/* @__PURE__ */ jsx(Button, {
									tone: "solid",
									onClick: () => void check(),
									disabled: checking,
									children: checking ? "Checking…" : "Check model"
								}), /* @__PURE__ */ jsx("p", {
									className: "text-sm text-muted",
									children: model.detail
								})]
							}),
							advice ? /* @__PURE__ */ jsxs("div", {
								className: "mt-4 grid gap-3 rounded-xl border border-line bg-bg p-3 text-sm",
								children: [
									/* @__PURE__ */ jsxs("div", { children: [
										/* @__PURE__ */ jsx("p", {
											className: "text-xs font-medium tracking-widest text-muted uppercase",
											children: "Models that fit this computer"
										}),
										/* @__PURE__ */ jsx("p", {
											className: "mt-1 text-fg",
											children: advice.headline
										}),
										/* @__PURE__ */ jsx("p", {
											className: "mt-1 text-muted",
											children: advice.detail
										})
									] }),
									/* @__PURE__ */ jsx("ul", {
										className: "grid gap-2",
										children: advice.picks.map((pick) => /* @__PURE__ */ jsxs("li", {
											className: "flex flex-wrap items-start justify-between gap-2",
											children: [/* @__PURE__ */ jsxs("p", { children: [
												/* @__PURE__ */ jsx("span", {
													className: "font-medium text-fg",
													children: pick.name
												}),
												/* @__PURE__ */ jsxs("span", {
													className: "text-muted",
													children: [" · ", pick.role === "best" ? "Best fit" : pick.role === "faster" ? "Faster" : "More room"]
												}),
												/* @__PURE__ */ jsx("span", {
													className: "mt-0.5 block text-muted",
													children: pick.why
												})
											] }), pick.installedAs ? /* @__PURE__ */ jsx(Button, {
												tone: "solid",
												onClick: () => patchPrefs({ llmModel: pick.installedAs || pick.name }),
												children: "Use"
											}) : /* @__PURE__ */ jsx("span", {
												className: "text-xs text-muted",
												children: "Not installed"
											})]
										}, pick.name))
									}),
									advice.installed.length > 0 ? /* @__PURE__ */ jsx("ul", {
										className: "grid gap-1",
										children: advice.installed.map((item) => /* @__PURE__ */ jsxs("li", {
											className: item.fit === "heavy" ? "text-down" : "text-muted",
											children: [
												item.name,
												": ",
												item.detail
											]
										}, item.name))
									}) : null,
									/* @__PURE__ */ jsx("p", {
										className: "text-muted",
										children: advice.caution
									})
								]
							}) : null,
							/* @__PURE__ */ jsxs("div", {
								className: "mt-4 rounded-xl border border-line bg-bg p-3 text-sm text-muted",
								children: [
									/* @__PURE__ */ jsx("p", {
										className: "text-fg",
										children: "On the Mac that hosts the model"
									}),
									/* @__PURE__ */ jsxs("p", {
										className: "mt-2",
										children: [
											"Ollama: set ",
											/* @__PURE__ */ jsx("span", {
												className: "text-fg",
												children: "OLLAMA_ORIGINS"
											}),
											" to this page's origin, then serve as usual. LM Studio: turn on the local server and copy its OpenAI-compatible base URL, including",
											" ",
											/* @__PURE__ */ jsx("span", {
												className: "text-fg",
												children: "/v1"
											}),
											"."
										]
									}),
									/* @__PURE__ */ jsx("p", {
										className: "mt-2",
										children: "A page on https cannot call http://127.0.0.1. Use an https tunnel to the Mac, or open NuzeHub over http on that machine. A remote browser does not keep a copy of the desk."
									})
								]
							}),
							/* @__PURE__ */ jsx("h3", {
								className: "hud-label mt-5 mb-2 text-accent",
								"data-nav-target": "settings:cloud",
								children: "Cloud providers · optional"
							}),
							/* @__PURE__ */ jsx(AiProvidersPanel, {})
						]
					})
				}),
				/* @__PURE__ */ jsx(Section, {
					id: "remote",
					label: "Remote access",
					children: /* @__PURE__ */ jsx(RemoteAccess, {})
				}),
				/* @__PURE__ */ jsx(Section, {
					id: "topics",
					label: "Topics and weight",
					children: /* @__PURE__ */ jsxs(Panel, {
						title: "Topics and weight",
						action: /* @__PURE__ */ jsx(ResetLink, { onClick: resetTopics }),
						children: [
							/* @__PURE__ */ jsx("p", {
								className: "mb-3 text-sm text-muted",
								children: "Drag a weight from 1 to 10. A higher value pulls matching stories up."
							}),
							/* @__PURE__ */ jsx("ul", {
								className: "grid gap-2",
								"data-list": "topics",
								children: topicPager.pageItems.map((item) => /* @__PURE__ */ jsxs("li", {
									className: "flex items-center gap-3",
									children: [
										/* @__PURE__ */ jsx("span", {
											className: "w-36 shrink-0 truncate text-sm",
											title: item.name,
											children: item.name
										}),
										/* @__PURE__ */ jsx("input", {
											type: "range",
											min: 1,
											max: 10,
											step: .1,
											value: item.weight,
											"aria-label": `${item.name} weight`,
											"aria-valuemin": 1,
											"aria-valuemax": 10,
											"aria-valuenow": item.weight,
											"aria-valuetext": item.weight.toFixed(1),
											onChange: (event) => {
												const weight = Math.min(10, Math.max(1, Math.round(Number(event.target.value) * 10) / 10));
												patchPrefs({ topics: prefs.topics.map((topicRow) => topicRow.id === item.id ? {
													...topicRow,
													weight
												} : topicRow) });
											},
											className: "hud-range min-w-24 flex-1"
										}),
										/* @__PURE__ */ jsx("span", {
											className: "w-8 shrink-0 text-right text-xs text-muted tabular-nums",
											children: item.weight.toFixed(1)
										}),
										/* @__PURE__ */ jsx(Button, {
											tone: "quiet",
											className: "shrink-0",
											onClick: () => patchPrefs({ topics: prefs.topics.filter((topicRow) => topicRow.id !== item.id) }),
											children: "Remove"
										})
									]
								}, item.id))
							}),
							/* @__PURE__ */ jsx(HudPager, {
								pager: topicPager,
								label: "topics"
							}),
							/* @__PURE__ */ jsxs("form", {
								className: "mt-3 flex flex-wrap gap-2",
								onSubmit: (event) => {
									event.preventDefault();
									const result = addTopic(prefs.topics, topic);
									if (!result.ok) {
										setTopicError(result.error);
										return;
									}
									patchPrefs({ topics: result.list });
									topicPager.showIndex(result.index);
									setTopic("");
									setTopicError(null);
								},
								children: [/* @__PURE__ */ jsx(TextInput, {
									"aria-label": "New topic",
									value: topic,
									onChange: (event) => {
										setTopic(event.target.value);
										if (topicError) setTopicError(null);
									},
									placeholder: "Add a topic",
									className: "max-w-xs"
								}), /* @__PURE__ */ jsx(Button, {
									tone: "solid",
									type: "submit",
									children: "Add"
								})]
							}),
							topicError ? /* @__PURE__ */ jsx("p", {
								className: "mt-2 text-sm text-down",
								role: "alert",
								children: topicError
							}) : null
						]
					})
				}),
				/* @__PURE__ */ jsx(Section, {
					id: "filters",
					label: "Filters",
					children: /* @__PURE__ */ jsxs("div", {
						className: "grid gap-4 @min-[64rem]:grid-cols-2",
						children: [
							/* @__PURE__ */ jsx(TagEditor, {
								title: "Concerns to downrank",
								hint: "Stories containing these phrases are hidden.",
								values: prefs.concerns,
								onChange: (concerns) => patchPrefs({ concerns })
							}),
							/* @__PURE__ */ jsx(TagEditor, {
								title: "Boost keywords",
								hint: "Extra weight when a story contains the word.",
								values: prefs.boostKeywords,
								onChange: (boostKeywords) => patchPrefs({ boostKeywords })
							}),
							/* @__PURE__ */ jsx(TagEditor, {
								title: "Block keywords",
								hint: "Hidden even if a topic matches.",
								values: prefs.blockKeywords,
								onChange: (blockKeywords) => patchPrefs({ blockKeywords })
							}),
							/* @__PURE__ */ jsx(TagEditor, {
								title: "Blocked sites",
								hint: "Host names, such as example.com.",
								values: prefs.blockedHosts,
								onChange: (blockedHosts) => patchPrefs({ blockedHosts })
							})
						]
					})
				}),
				/* @__PURE__ */ jsx(Section, {
					id: "sources",
					label: "Sources",
					children: /* @__PURE__ */ jsxs(Panel, {
						title: "Sources",
						action: /* @__PURE__ */ jsx(ResetLink, { onClick: resetSources }),
						children: [
							/* @__PURE__ */ jsx("ul", {
								className: "grid gap-2",
								"data-list": "sources",
								children: sourcePager.pageItems.map((source) => /* @__PURE__ */ jsxs("li", {
									className: "flex flex-wrap items-center gap-2 border-b border-[color-mix(in_srgb,var(--color-line)_60%,transparent)] px-1 py-1",
									children: [
										/* @__PURE__ */ jsxs("button", {
											type: "button",
											role: "checkbox",
											"aria-checked": source.enabled,
											"aria-label": `${source.name} enabled`,
											onClick: () => patchPrefs({ sources: prefs.sources.map((row) => row.id === source.id ? {
												...row,
												enabled: !row.enabled
											} : row) }),
											className: "hud-opt w-16 shrink-0",
											children: [/* @__PURE__ */ jsx(HudOptBox, { checked: source.enabled }), /* @__PURE__ */ jsx("span", {
												className: "hud-opt-label",
												children: source.enabled ? "On" : "Off"
											})]
										}),
										/* @__PURE__ */ jsxs("div", {
											className: "min-w-0 flex-1",
											children: [/* @__PURE__ */ jsx("p", {
												className: "text-sm",
												children: source.name
											}), /* @__PURE__ */ jsx("p", {
												className: "truncate text-xs text-muted",
												children: source.url
											})]
										}),
										/* @__PURE__ */ jsx(Button, {
											tone: "quiet",
											onClick: () => patchPrefs({ sources: prefs.sources.filter((row) => row.id !== source.id) }),
											children: "Remove"
										})
									]
								}, source.id))
							}),
							/* @__PURE__ */ jsx(HudPager, {
								pager: sourcePager,
								label: "sources"
							}),
							/* @__PURE__ */ jsxs("form", {
								className: "mt-3 grid gap-2 @min-[40rem]:grid-cols-2",
								onSubmit: (event) => {
									event.preventDefault();
									const result = addSource(prefs.sources, sourceName, sourceUrl);
									if (!result.ok) {
										setSourceError(result.error);
										return;
									}
									patchPrefs({ sources: result.list });
									sourcePager.showIndex(result.index);
									setSourceName("");
									setSourceUrl("");
									setSourceError(null);
								},
								children: [
									/* @__PURE__ */ jsx(TextInput, {
										"aria-label": "Source name",
										value: sourceName,
										onChange: (event) => setSourceName(event.target.value),
										placeholder: "Name"
									}),
									/* @__PURE__ */ jsx(TextInput, {
										"aria-label": "Feed URL",
										value: sourceUrl,
										onChange: (event) => setSourceUrl(event.target.value),
										placeholder: "https://…/feed"
									}),
									/* @__PURE__ */ jsx(Button, {
										tone: "solid",
										type: "submit",
										children: "Add feed"
									})
								]
							}),
							sourceError ? /* @__PURE__ */ jsx("p", {
								className: "mt-2 text-sm text-down",
								children: sourceError
							}) : null
						]
					})
				}),
				/* @__PURE__ */ jsx(Section, {
					id: "market-sources",
					label: "Markets data source",
					children: /* @__PURE__ */ jsx(Panel, {
						title: "Markets data source",
						kicker: "Fallback order",
						children: /* @__PURE__ */ jsx(MarketSourcesPanel, {})
					})
				}),
				/* @__PURE__ */ jsx(Section, {
					id: "hazard-sources",
					label: "Hazard sources (GEO)",
					children: /* @__PURE__ */ jsx(Panel, {
						title: "Hazard sources (GEO)",
						kicker: "Priority and fallback",
						children: /* @__PURE__ */ jsx(HazardSourcesPanel, {})
					})
				}),
				/* @__PURE__ */ jsx(Section, {
					id: "voice",
					label: "How the model should sound",
					children: /* @__PURE__ */ jsxs(Panel, {
						title: "How the model should sound",
						action: /* @__PURE__ */ jsx(ResetLink, { onClick: resetVoice }),
						children: [
							/* @__PURE__ */ jsx("div", {
								className: "flex flex-wrap gap-2",
								children: [
									"plain",
									"direct",
									"warm"
								].map((tone) => /* @__PURE__ */ jsx(Chip, {
									active: prefs.tone === tone,
									onClick: () => patchPrefs({ tone }),
									children: tone
								}, tone))
							}),
							/* @__PURE__ */ jsx("div", {
								className: "mt-3 flex flex-wrap gap-2",
								children: [
									"brief",
									"standard",
									"deep"
								].map((summaryLength) => /* @__PURE__ */ jsx(Chip, {
									active: prefs.summaryLength === summaryLength,
									onClick: () => patchPrefs({ summaryLength }),
									children: summaryLength
								}, summaryLength))
							}),
							/* @__PURE__ */ jsx("p", {
								className: "mt-3 text-sm text-muted",
								children: "Brief, standard, and deep only shorten the other answers. The written brief is not held to a word count. By default it goes deep on the highest-weighted topics, connects those stories to the quotes, and keeps a link on every source it uses."
							}),
							/* @__PURE__ */ jsxs("div", {
								className: "mt-3",
								children: [/* @__PURE__ */ jsxs(Chip, {
									active: prefs.liveSearch !== false,
									onClick: () => patchPrefs({ liveSearch: prefs.liveSearch === false }),
									children: ["Live search ", prefs.liveSearch === false ? "off" : "on"]
								}), /* @__PURE__ */ jsx("p", {
									className: "mt-2 text-sm text-muted",
									children: "When this is on, Write the brief and Chat can search a live news index. The model still runs on your machine. Results come back with links, and those links are kept on the answer."
								})]
							}),
							/* @__PURE__ */ jsx("label", {
								className: "mt-4 block text-sm text-muted",
								htmlFor: "focal",
								children: "Focal note. An action includes it when Focus note is on."
							}),
							/* @__PURE__ */ jsx(TextArea, {
								id: "focal",
								value: prefs.focalNote,
								onChange: (event) => patchPrefs({ focalNote: event.target.value }),
								className: "mt-2 min-h-24",
								placeholder: "What you are actually trying to follow this month."
							})
						]
					})
				}),
				/* @__PURE__ */ jsx(Section, {
					id: "told",
					label: "What the model is told",
					children: /* @__PURE__ */ jsx("div", {
						id: "what-the-model-is-told",
						children: /* @__PURE__ */ jsx(AiControls, { action: /* @__PURE__ */ jsx(ResetLink, { onClick: () => patchPrefs({ ai: {} }) }) })
					})
				}),
				/* @__PURE__ */ jsx(Section, {
					id: "morning",
					label: "Morning brief sections",
					children: /* @__PURE__ */ jsxs(Panel, {
						title: "Morning brief sections",
						action: /* @__PURE__ */ jsx(ResetLink, { onClick: resetBriefLayout }),
						children: [
							/* @__PURE__ */ jsx("div", {
								className: "flex flex-wrap gap-2",
								children: [
									["news", "News"],
									["geo", "Geopolitics"],
									["day", "Day"],
									["markets", "Markets"],
									["ideas", "Ideas"]
								].map(([key, label]) => /* @__PURE__ */ jsx(Chip, {
									kind: "checkbox",
									active: prefs.widgets[key],
									onClick: () => patchPrefs({ widgets: {
										...prefs.widgets,
										[key]: !prefs.widgets[key]
									} }),
									children: label
								}, key))
							}),
							/* @__PURE__ */ jsx("p", {
								className: "mt-4 mb-2 text-xs font-medium tracking-widest text-muted uppercase",
								children: "Order on the brief"
							}),
							/* @__PURE__ */ jsx("p", {
								className: "mb-2 text-sm text-muted",
								children: "These buttons move geopolitics, the feeds, and the day column on Brief."
							}),
							/* @__PURE__ */ jsx("div", {
								className: "grid gap-2",
								children: briefLayout(prefs.homeOrder).map((id, index, order) => /* @__PURE__ */ jsxs("div", {
									className: "flex items-center justify-between gap-2 rounded-md border border-line px-3 py-2",
									children: [/* @__PURE__ */ jsx("span", {
										className: "text-sm",
										children: layoutLabel(id)
									}), /* @__PURE__ */ jsxs("span", {
										className: "flex gap-1",
										children: [/* @__PURE__ */ jsx(Button, {
											tone: "quiet",
											disabled: index === 0,
											onClick: () => {
												const copy = [...order];
												const [item] = copy.splice(index, 1);
												copy.splice(index - 1, 0, item);
												patchPrefs({
													homeOrder: copy,
													sectionOrder: {
														...prefs.sectionOrder ?? {},
														brief: applyBriefHomeOrder(prefs.sectionOrder?.brief, copy)
													}
												});
											},
											children: "Up"
										}), /* @__PURE__ */ jsx(Button, {
											tone: "quiet",
											disabled: index === order.length - 1,
											onClick: () => {
												const copy = [...order];
												const [item] = copy.splice(index, 1);
												copy.splice(index + 1, 0, item);
												patchPrefs({
													homeOrder: copy,
													sectionOrder: {
														...prefs.sectionOrder ?? {},
														brief: applyBriefHomeOrder(prefs.sectionOrder?.brief, copy)
													}
												});
											},
											children: "Down"
										})]
									})]
								}, id))
							})
						]
					})
				}),
				/* @__PURE__ */ jsx(Section, {
					id: "transfer",
					label: "Import and export",
					children: /* @__PURE__ */ jsxs(Panel, {
						title: "Import and export",
						children: [
							/* @__PURE__ */ jsx("p", {
								className: "mb-3 text-sm text-muted",
								children: "Settings covers appearance, sources, topics, the watchlist, the model, and what the model is told. Importing settings does not replace tasks, the calendar, ideas, or notes."
							}),
							/* @__PURE__ */ jsxs("div", {
								className: "flex flex-wrap gap-2",
								children: [/* @__PURE__ */ jsx(Button, {
									tone: "solid",
									onClick: downloadSettings,
									children: "Export settings"
								}), /* @__PURE__ */ jsx(FileButton, {
									label: "Import settings",
									onText: (text) => applyFile(text, "settings")
								})]
							}),
							/* @__PURE__ */ jsx("p", {
								className: "mt-4 mb-3 text-sm text-muted",
								children: "A full profile also includes tasks, the calendar, ideas, alerts, and the saved brief."
							}),
							/* @__PURE__ */ jsxs("div", {
								className: "flex flex-wrap gap-2",
								children: [/* @__PURE__ */ jsx(Button, {
									tone: "ghost",
									onClick: () => download("nuzehub-profile.json", exportSnapshot()),
									children: "Export profile"
								}), /* @__PURE__ */ jsx(FileButton, {
									label: "Import profile",
									onText: (text) => applyFile(text, "profile")
								})]
							}),
							importNote ? /* @__PURE__ */ jsx("p", {
								className: "mt-2 text-sm text-muted",
								children: importNote
							}) : null,
							importError ? /* @__PURE__ */ jsx("p", {
								className: "mt-2 text-sm text-down",
								children: importError
							}) : null
						]
					})
				})
			]
		})]
	});
}
function RemoteAccess() {
	// Host-only card (show / rotate the key, network address): the host computer or a trusted device.
	const trusted = isTrustedDevice();
	const remote = !canManageHost();
	const [key, setKey] = useState(null);
	const [shown, setShown] = useState(false);
	const [note, setNote] = useState(null);
	const [hosts, setHosts] = useState([]);
	const [port, setPort] = useState(8080);
	const [lanHost, setLanHost] = useState("");
	const [draft, setDraft] = useState("");
	useEffect(() => {
		if (remote) return;
		Promise.resolve(hostApi).then(async ({ remoteCard }) => {
			const card = await remoteCard();
			setKey(card.key);
			setHosts(card.hosts);
			setPort(card.port || Number(window.location.port) || 8080);
			setLanHost(card.lanHost);
			setDraft(card.lanHost);
		});
	}, [remote]);
	const livePort = port || Number(window.location.port) || 8080;
	const custom = key && draft.trim() ? joinAddress(draft, key, livePort) : null;
	const detected = key ? hosts.map((host) => joinAddress(host, key, livePort)).filter((item) => Boolean(item)) : [];
	return /* @__PURE__ */ jsxs(Panel, {
		title: "Remote access",
		kicker: "One desk, on this server",
		action: remote ? null : /* @__PURE__ */ jsx(ResetLink, { onClick: () => {
			setDraft("");
			Promise.resolve(hostApi).then(async ({ saveLanHost }) => {
				try {
					const saved = await saveLanHost({ data: { lanHost: "" } });
					setLanHost(saved.lanHost);
					setNote("Reset the saved address.");
				} catch (error) {
					setNote(error instanceof Error ? error.message : "That address could not be cleared.");
				}
			});
		} }),
		children: [
			/* @__PURE__ */ jsx("p", {
				className: "mb-3 text-sm leading-relaxed text-muted",
				children: trusted ? "This device is trusted (NUZEHUB_TRUSTED_IPS on the host), so it opens without the key and can show or change it. Notes, settings, and model calls stay on the computer that hosts NuzeHub. Nothing is written to this device." : remote ? "This browser is one session on the shared desk. It stays signed in when you refresh. Notes, settings, and model calls stay on the computer that hosts NuzeHub. Nothing is written to this device. Other browsers with the key see the same desk." : "Open NuzeHub from as many other devices as you want, with the API key or with a local network address that already includes the key. They all use this same desk and stay in step with it. A device does not keep its own copy. Each session stays signed in across refreshes."
			}),
			remote ? /* @__PURE__ */ jsx(Button, {
				tone: "solid",
				onClick: () => {
					Promise.resolve(hostApi).then(async ({ releaseHost }) => {
						await releaseHost();
						window.location.reload();
					});
				},
				children: "End this session"
			}) : /* @__PURE__ */ jsxs("div", {
				className: "grid gap-4",
				children: [/* @__PURE__ */ jsxs("div", {
					className: "grid gap-2",
					children: [
						/* @__PURE__ */ jsx("p", {
							className: "text-xs font-medium tracking-widest text-muted uppercase",
							children: "Remote API key"
						}),
						/* @__PURE__ */ jsx("p", {
							className: "font-mono text-sm break-all text-fg",
							children: shown && key ? key : "••••••••••••••••••••"
						}),
						/* @__PURE__ */ jsxs("div", {
							className: "flex flex-wrap gap-2",
							children: [
								/* @__PURE__ */ jsx(Button, {
									tone: "ghost",
									onClick: () => setShown((value) => !value),
									disabled: !key,
									children: shown ? "Hide key" : "Show key"
								}),
								/* @__PURE__ */ jsx(Button, {
									tone: "ghost",
									disabled: !key,
									onClick: () => {
										if (!key) return;
										navigator.clipboard.writeText(key).then(() => setNote("Copied the key."), () => setNote("Copy it from the field after you show it."));
									},
									children: "Copy key"
								}),
								/* @__PURE__ */ jsx(Button, {
									tone: "solid",
									onClick: () => {
										Promise.resolve(hostApi).then(async ({ rotateHostKey }) => {
											const next = await rotateHostKey();
											setKey(next.key);
											setShown(true);
											setNote("New key. Browsers that used the old key need this one. The terminal running the desk printed it again.");
										});
									},
									children: "New key"
								})
							]
						})
					]
				}), /* @__PURE__ */ jsxs("div", {
					className: "grid gap-2",
					children: [
						/* @__PURE__ */ jsx("p", {
							className: "text-xs font-medium tracking-widest text-muted uppercase",
							children: "Local network address"
						}),
						/* @__PURE__ */ jsx("p", {
							className: "text-sm text-muted",
							children: "Type a host on this network. Saving it builds an address that includes the key, and prints that address in the terminal where the desk was started."
						}),
						/* @__PURE__ */ jsx(TextInput, {
							"aria-label": "Custom local network address",
							value: draft,
							spellCheck: false,
							placeholder: "192.168.x.y or macbook.local",
							onChange: (event) => setDraft(event.target.value)
						}),
						hosts.length > 0 ? /* @__PURE__ */ jsx("div", {
							className: "flex flex-wrap gap-2",
							children: hosts.map((host) => /* @__PURE__ */ jsx(Button, {
								tone: "quiet",
								onClick: () => setDraft(host),
								children: host
							}, host))
						}) : /* @__PURE__ */ jsx("p", {
							className: "text-sm text-muted",
							children: "No other network interface was found. You can still type a hostname."
						}),
						/* @__PURE__ */ jsxs("div", {
							className: "flex flex-wrap gap-2",
							children: [/* @__PURE__ */ jsx(Button, {
								tone: "solid",
								disabled: !draft.trim(),
								onClick: () => {
									Promise.resolve(hostApi).then(async ({ saveLanHost }) => {
										try {
											const saved = await saveLanHost({ data: { lanHost: draft } });
											setLanHost(saved.lanHost);
											setNote("Saved. The address with the key is below, and in the terminal.");
										} catch (error) {
											setNote(error instanceof Error ? error.message : "That address could not be saved.");
										}
									});
								},
								children: "Create address"
							}), lanHost ? /* @__PURE__ */ jsx(Button, {
								tone: "quiet",
								onClick: () => {
									setDraft("");
									Promise.resolve(hostApi).then(async ({ saveLanHost }) => {
										try {
											const saved = await saveLanHost({ data: { lanHost: "" } });
											setLanHost(saved.lanHost);
											setNote("Cleared the custom address.");
										} catch (error) {
											setNote(error instanceof Error ? error.message : "That address could not be cleared.");
										}
									});
								},
								children: "Clear saved address"
							}) : null]
						}),
						custom ? /* @__PURE__ */ jsxs("div", {
							className: "grid gap-2",
							children: [
								/* @__PURE__ */ jsx("p", {
									className: "text-xs font-medium tracking-widest text-muted uppercase",
									children: "Address with key"
								}),
								/* @__PURE__ */ jsx("p", {
									className: "font-mono text-sm break-all text-fg",
									children: shown ? custom : custom.replace(/key=[^&]+/, "key=••••")
								}),
								/* @__PURE__ */ jsx(Button, {
									tone: "ghost",
									onClick: () => {
										navigator.clipboard.writeText(custom).then(() => setNote("Copied the address."), () => setNote("Show the key, then copy the address."));
									},
									children: "Copy address"
								})
							]
						}) : null,
						detected.length > 0 ? /* @__PURE__ */ jsxs("div", {
							className: "grid gap-2",
							children: [/* @__PURE__ */ jsx("p", {
								className: "text-xs font-medium tracking-widest text-muted uppercase",
								children: "Detected on this computer"
							}), detected.map((url) => /* @__PURE__ */ jsx("p", {
								className: "font-mono text-sm break-all text-fg",
								children: shown ? url : url.replace(/key=[^&]+/, "key=••••")
							}, url))]
						}) : null
					]
				})]
			}),
			note ? /* @__PURE__ */ jsx("p", {
				className: "mt-2 text-sm text-muted",
				children: note
			}) : null
		]
	});
}
function ResetLink({ onClick }) {
	return /* @__PURE__ */ jsx("button", {
		type: "button",
		onClick,
		className: "hud-btn hud-btn--quiet",
		children: "Reset to defaults"
	});
}
function FileButton({ label, onText }) {
	return /* @__PURE__ */ jsxs("label", {
		className: "hud-btn cursor-pointer",
		children: [label, /* @__PURE__ */ jsx("input", {
			type: "file",
			accept: "application/json,.json",
			className: "sr-only",
			"data-hud-ok": "file-input",
			onChange: (event) => {
				const file = event.target.files?.[0];
				if (!file) return;
				file.text().then(onText);
				event.target.value = "";
			}
		})]
	});
}
const RAMS = [
	8,
	16,
	24,
	32,
	48,
	64,
	128
];
function readBrainPrefs(raw) {
	if (!raw || typeof raw !== "object") return {};
	const record = raw;
	const next = {};
	if (typeof record.systemPrompt === "string") next.systemPrompt = record.systemPrompt;
	if (typeof record.temperature === "number") next.temperature = record.temperature;
	if (typeof record.maxTokens === "number") next.maxTokens = record.maxTokens;
	if (typeof record.tagCount === "number") next.tagCount = record.tagCount;
	if (typeof record.includeLinks === "boolean") next.includeLinks = record.includeLinks;
	if (typeof record.includeArchives === "boolean") next.includeArchives = record.includeArchives;
	if (typeof record.autoTag === "boolean") next.autoTag = record.autoTag;
	if (typeof record.autoEmbed === "boolean") next.autoEmbed = record.autoEmbed;
	if (typeof record.embedModel === "string") next.embedModel = record.embedModel;
	if (typeof record.modelOverride === "string") next.modelOverride = record.modelOverride;
	if (typeof record.maxContextNotes === "number") next.maxContextNotes = record.maxContextNotes;
	if (RAMS.includes(record.ramGb)) next.ramGb = record.ramGb;
	return next;
}
function layoutLabel(id) {
	if (id === "geo") return "Geopolitics + natural hazards";
	if (id === "feeds") return "Feeds";
	return "Day and markets";
}
function isLightSwatch(color) {
	const m = /^#([0-9a-f]{6})$/i.exec(String(color));
	if (!m) return false;
	const n = parseInt(m[1], 16);
	return ((n >> 16) & 255) * 0.299 + ((n >> 8) & 255) * 0.587 + (n & 255) * 0.114 > 200;
}
function Swatch({ label, color, active, onClick }) {
	return /* @__PURE__ */ jsxs("button", {
		type: "button",
		role: "radio",
		"aria-checked": Boolean(active),
		onClick,
		className: "hud-opt",
		children: [
			/* @__PURE__ */ jsx(HudOptBox, { checked: Boolean(active), kind: "radio" }),
			/* @__PURE__ */ jsx("span", {
				"aria-hidden": true,
				className: "size-2.5 shrink-0 border border-line",
				// 1.2.6: light swatches get a visible hairline so an off-white chip still reads on every theme.
				style: isLightSwatch(color) ? { background: color, borderColor: "color-mix(in srgb, var(--color-fg) 35%, transparent)" } : { background: color }
			}),
			/* @__PURE__ */ jsx("span", {
				className: "hud-opt-label",
				children: label
			})
		]
	});
}
function TagEditor({ title, hint, values, onChange }) {
	const [draft, setDraft] = useState("");
	return /* @__PURE__ */ jsxs(Panel, {
		title,
		action: /* @__PURE__ */ jsx(ResetLink, { onClick: () => onChange([]) }),
		children: [
			/* @__PURE__ */ jsx("p", {
				className: "mb-2 text-sm text-muted",
				children: hint
			}),
			/* @__PURE__ */ jsx("div", {
				className: "flex flex-wrap gap-2",
				children: values.map((value) => /* @__PURE__ */ jsxs(Chip, {
					onClick: () => onChange(values.filter((item) => item !== value)),
					children: [value, " ×"]
				}, value))
			}),
			/* @__PURE__ */ jsxs("form", {
				className: "mt-3 flex gap-2",
				onSubmit: (event) => {
					event.preventDefault();
					const next = draft.trim();
					if (!next || values.includes(next)) return;
					onChange([...values, next]);
					setDraft("");
				},
				children: [/* @__PURE__ */ jsx(TextInput, {
					"aria-label": title,
					value: draft,
					onChange: (event) => setDraft(event.target.value)
				}), /* @__PURE__ */ jsx(Button, {
					tone: "solid",
					type: "submit",
					children: "Add"
				})]
			})
		]
	});
}
