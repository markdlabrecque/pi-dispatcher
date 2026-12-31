// The dispatcher on the page: its switches on its Settings, and its texts.
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { CheckRow, ForumIcon } from "@earendil-works/pi-roam/v1/web";
import { switchesPage } from "@earendil-works/pi-roam/v1/web/harness";
import { DispatcherKind, SWITCHES } from "./contract.ts";
import { messages } from "./messages.ts";

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	switchesPage(self, DispatcherKind, {
		makeRow: CheckRow,
		title: messages.message("kindTitle"),
		icon: ForumIcon,
		switches: SWITCHES,
		note: messages.message("toolsNote"),
		hiddenLine: messages.message("hiddenLine"),
		labels: {
			projects: { label: messages.message("toolProjects") },
			delegate: { label: messages.message("toolDelegate") },
			send: { label: messages.message("toolSend") },
			result: { label: messages.message("toolResult") },
		},
	});
});
