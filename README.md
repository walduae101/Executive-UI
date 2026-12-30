# Executive UI

[العربية](README.ar.md)

Gives your [Cloudroom](https://www.cloudroom.dev) the look, the sounds, the dashboard and the skills of the author's own setup. You approve once in the app, and you can go back.

## Install

1. In Cloudroom open **Plugins**, search for **Executive UI** and install it.
2. Open **Executive UI** in the sidebar and press **Apply Executive UI**.
3. After a minute or two the Cloudroom app on your computer shows a card with every source. Press **Apply** there. The card stays open and says "Applying" until everything has arrived. That takes several minutes the first time, because each plugin is downloaded and built. Leave Cloudroom open.
4. When the page says that it is in place, reload the window.

If something is missing after a lost connection, press **Try again**. What is already there is kept.

This needs the Cloudroom desktop app. Without it there is no card. The setup then starts when you press **Apply Executive UI**, and Cloudroom refuses most of the plugins.

**Go back** on the same page restores your earlier theme, sidebar and plugin settings and switches the added plugins off. It deletes nothing, and the skills stay. Cloudroom cannot read the settings of a plugin that is switched off, so those do not return. On Windows restart Cloudroom afterwards, because the processor limit of Executive Center ends only then.

## Install from the command line

The same setup is one file. This way needs no plugin, and you save the way back yourself.

1. Save what you have now, so you can go back:

   ```
   room-cli setup export -o my-setup-before.json
   ```

2. Load the catalogue and see what would change. Nothing is changed yet:

   ```
   room-cli marketplace refresh
   ```

   ```
   room-cli setup apply https://raw.githubusercontent.com/walduae101/Executive-UI/main/executive-ui.json --dry-run
   ```

3. Apply it, then press the approval in Cloudroom:

   ```
   room-cli setup apply https://raw.githubusercontent.com/walduae101/Executive-UI/main/executive-ui.json
   ```

   The first time takes several minutes, because each plugin is downloaded and built. If a plugin or a skill is reported as failed after a lost connection, run the same command again. What is already there is kept, and a skill you have by then is listed as "already installed".

4. Reload the Cloudroom window and open **Executive Center** in the sidebar.

## What changes and what stays

Your chats, projects, sign-ins, custom instructions and other plugins stay. Your general settings stay too.

These take the values of this setup: the theme and icon colour of Cloudroom (back to Default), the arrangement of the sidebar, the switches for chat names, chat purpose, suggestions and review offers, and the settings of the plugins listed below, of Workflows and of the question cards.

## What you get

**The dashboard: [Executive Center](https://github.com/walduae101/room-plugin-executive-center).** Describe a project in your own words. A manager agent splits it into tasks, other agents plan, build, test and review them, and one page shows you what waits for you, what is happening and what is finished, with pictures. The rules the agents follow are part of the plugin, so they arrive with it.

**The look: [Chat Personas](https://github.com/walduae101/room-plugin-chat-personas).** Codex style with a blue accent, wide spacing, chat text at 18 px, code at 16 px, sidebar at 17 px, studio sounds, previews of pictures and videos, follow-up buttons and a prompt improver.

**The rest of the screen**

| Plugin | What it does |
|---|---|
| homepage | A start page with your projects |
| project-palette | A colour for each project |
| project-autosort | Projects at work move to the top |
| acp-profile-icons | The marks of eight agent providers in the model picker |
| retitle | Names chats after the first reply |
| bb-recap | A short recap of a chat |
| multi-repo-git | Groups related projects, searches recent chats and shows the Git changes of each repository |
| github | Issues and pull requests |
| at-plugin | Find a plugin while you write, with # or @ |
| forage | Web research for agents, kept in a tab of the chat |
| self-monitoring | Reminds Pi, Cloudroom and Uncensored agents to check their claims and finish the work. Claude Code, Codex and Cursor are left out |

These come from the Cloudroom catalogue and belong to their authors. The app shows each source before you approve.

**Skills for the agents.** 24 public skills for design, motion, copy and review, installed from their own repositories. Executive Center brings three more of its own. A skill you already have is left as it is.

**Five snippets, in a separate step.** Download [`snippets.json`](snippets.json) and run `room-cli snippets import --file snippets.json`. You can then type `!plan`, `!review`, `!plain`, `!fix` or `!ship`.

## The author's exact setup

`executive-ui-exact.json` adds personal choices. Read them before you use it:

- Your own custom instructions are replaced by one that makes agents always answer in Arabic, with the digits 0 to 9.
- Codex is the default agent, and 14 other agents are hidden.
- Your general Cloudroom settings are replaced.
- Work continues on a Cloudroom model when a plan reaches its limit, which can use Cloudroom credits.
- Uploads are saved to the cloud.
- The Director watches your chats and can message agents that are stuck.
- Backup Login, RepoSync and Sites are switched on. Backup Login and RepoSync do nothing until you set them up. Read the warning about provider terms in the app before you use Backup Login.

To let the agents of Executive Center use the same models in the same order, download [`executive-center.json`](executive-center.json). Use a normal Command Prompt or terminal, not an agent in a chat. Save your own list first:

```
room-cli executive-center defaults > my-models-before.json
```

```
room-cli executive-center apply-defaults --file executive-center.json
```

It replaces your list of models and the models of the six main agents. To go back, apply `my-models-before.json` in the same way. Models you have no access to are of no use to you there, so check the list under Settings in Executive Center afterwards.

## Good to know

- **Enter improves a message first.** Enter rewrites a message of three words or more and shows it to you. Press Enter again to send it, or Ctrl+Enter to send your own words. To stop this, set the Prompt Enhancer to Manual or Off in the settings of Chat Personas.
- **A short rule for the agents.** Chat Personas tells agents to make the smallest complete change (its Ponytail setting). Off stops the rule. It also writes this mode to the settings file of the separate Ponytail tool on this computer, in place of what was there, and going back does not undo that file.
- **Half of the processor.** On Windows, Executive Center limits all agents of Cloudroom together to half of the processor. You can change that in its settings.
- The plugins and skills come from several authors. The plugins run with the rights of any Cloudroom plugin.
- Follow-up buttons, the prompt improver, recaps and chat names ask a model, so they use a little of your AI plan. Each can be switched off in the settings of its plugin.
- To go back after the command line way, run `room-cli setup apply my-setup-before.json`, then remove the plugins you do not want on the Plugins page. The public skills and the snippets stay until you remove them: `room-cli skill list`, then `room-cli skill delete <skill-id>`. If you used the exact file and had no custom instructions before, also run `room-cli instructions clear`, or agents keep answering in Arabic.
- Before you remove Executive Center, know that its projects and tasks are its own data.
- Never in these files: keys, passwords, chats, project names, and the names or settings of the author's cloud environment.

## Change it

The parts of the setup files are in `setup/`. After a change run `node tools/build.mjs`, then `node --test tests/setup.test.mjs`. There is nothing to install for that.

The page in Cloudroom is `app.tsx`, and `server.ts` applies the setup and remembers the way back. Run `npm install`, then `npm test`, `npm run typecheck` and `npm run build`.

[MIT](LICENSE). The plugins and public skills keep their own licences.
