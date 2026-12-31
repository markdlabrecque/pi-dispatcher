// The plugin's texts people read.
import { dispatcherPlugin } from "./plugin.ts";

export const messages = dispatcherPlugin.messages({
	en: {
		kindTitle: "Dispatcher",
		tickRead: "See which dispatcher tools are on",
		tickUse: "Start sessions in other projects, send them more work and read their answers",
		tickEdit: "Switch dispatcher tools on and off",
		toolsNote:
			"Agents at and below the place this applies from can start a session with a prompt in any project that is not " +
			"Private, without a role there. A dispatched session can't dispatch further. A session it started can be sent " +
			"more work, and the next finish after each send is reported.",
		hiddenLine: "Disabled here: agents here and below dispatch nothing, and nothing is dispatched into this project.",
		toolProjects: "List projects",
		toolDelegate: "Start a session in another project",
		toolSend: "Send more work to sessions it started",
		toolResult: "Read the answers of sessions it started",
	},
	de: {
		kindTitle: "Dispatcher",
		tickRead: "Sehen, welche Dispatcher-Werkzeuge an sind",
		tickUse: "Sitzungen in anderen Projekten starten, ihnen weitere Arbeit senden und ihre Antworten lesen",
		tickEdit: "Dispatcher-Werkzeuge ein- und ausschalten",
		toolsNote:
			"Agenten an und unter dem Ort, von dem dies gilt, können ohne Rolle in jedem nicht privaten Projekt eine " +
			"Sitzung mit einem Auftrag starten. Eine so gestartete Sitzung kann nicht weiter delegieren. Einer gestarteten " +
			"Sitzung kann weitere Arbeit gesendet werden, und das nächste Ende nach jedem Senden wird gemeldet.",
		hiddenLine:
			"Hier deaktiviert: Agenten hier und darunter delegieren nicht, und nichts wird in dieses Projekt delegiert.",
		toolProjects: "Projekte auflisten",
		toolDelegate: "Eine Sitzung in einem anderen Projekt starten",
		toolSend: "Gestarteten Sitzungen weitere Arbeit senden",
		toolResult: "Antworten der gestarteten Sitzungen lesen",
	},
});
