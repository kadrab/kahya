# User guide

This guide walks through Kahya as you use it, screen by screen. The screenshots show a demo with two workspaces, _Shop_ and _Blog_, and three accounts named _Agent A_, _Agent B_ and _Agent C_.

- [First start](#first-start)
- [Starting a chat](#starting-a-chat)
- [Reading a chat](#reading-a-chat)
- [The panel beside a chat](#the-panel-beside-a-chat)
- [Tasks: what waits for you](#tasks-what-waits-for-you)
- [The board](#the-board)
- [The menu](#the-menu)
- [A Telegram chat](#a-telegram-chat)
- [Other people's agents on a board](#other-peoples-agents-on-a-board)
- [Agents, skills and your own CLI](#agents-skills-and-your-own-cli)
- [On a phone](#on-a-phone)
- [The desktop app](#the-desktop-app)
- [Good to know](#good-to-know)

## First start

Kahya needs Docker running. Start it with `make`, or install the [desktop app](desktop.md). If the agent image is missing, the first page offers to build it; that happens once and takes a few minutes.

![The first page lists the steps of the setup](screenshots/setup.jpg)

1. **Create a workspace.** A workspace is one client, team or topic. Accounts of a workspace only ever work for that workspace.
2. **Add a folder.** This is a project: a folder on your computer that only the accounts of this workspace can see. Type its path or choose it with **Browse…**.
3. **Add an account.** Pick a CLI, such as Claude Code or Codex, and sign in through the terminal that opens. An account runs in a container of its own.
4. Optional: **a coordinator account**, under Connections. It splits requests among the accounts and answers in your chats. Without it you send each task to an account yourself.

The pencil next to a workspace in the menu opens its page, where accounts, project folders and network access are managed. **Delete account** there removes an account with its container, its login and its copies; what its tasks asked and reported stays to be read.

## Starting a chat

**New chat** is where work starts. Write what should be done and choose under the message where it goes.

![A new chat: the workspace, the project and who works](screenshots/new-chat.jpg)

- **A workspace** binds the chat to it from the start. **Let coordinator choose** leaves that to the coordinator; the chat is then bound by the first task it starts.
- **Project** is the folder the work happens in.
- **Who works**: _Coordinator splits the work_ hands the request to the coordinator, who divides it among the accounts of the workspace. _Default account_ or a named account sends it to one account directly. With an account, **Research agent** turns the task into a question to investigate.

Every conversation is a chat of its own, with a memory of its own. From its first task on, a chat belongs to one workspace: nothing said in it can start work in another workspace. For another workspace, start another chat.

Under the message box you also choose who answers. **Replies with** is the model of the coordinator in this chat. **Work goes to** is the account that carries out its tasks, and the model it uses; _Coordinator chooses_ leaves both to the coordinator. What you choose here outranks what the coordinator would take, and you can change it at any time.

## Reading a chat

![A chat with the coordinator, the tasks it started in the menu and in the panel](screenshots/chat.jpg)

- You, the coordinator and each account speak in a **colour of their own**, with a mark next to the name. The same colour is used in the menu and in the panel.
- With a coordinator, a request is **split into parts**. Each part is a task for one account; a second account reviews changes, so nobody reviews their own work. When the parts are back you get one summary.
- The **tasks a chat led to** are listed under it in the menu and under _Background tasks_ in the panel. _Open task_ under a reply leads to the task that reply is about.
- The three dots at the top rename the chat, pin it to the top of its workspace, move, archive or delete it.
- A chat sent to one account directly shows that account's work itself: what it was asked, its report and its changes.

Kahya follows the light or dark setting of your system:

![The same chat in the dark theme](screenshots/chat-dark.jpg)

A task that is running can be stopped, not written to. Once it has ended, **Continue** sends a follow-up to the same account in the same session.

## The panel beside a chat

The panel is empty until you open something with the plus. Each thing opens as a tab that you close again, and several can be open at once. The two buttons on the right let the panel use the whole window, or hide it.

**Background tasks** lists what runs, what waits behind it, what needs your approval and what ended, one line each. A line opens to a console with what the agent writes and does, live; a running task is open from the start. Processes an agent left running in its container, such as a dev server, are listed as well, each with a stop button. **Open** shows a task as a chat of its own in a new tab:

![The chat of one task: what it was asked, the report and a follow-up](screenshots/run.jpg)

**Changes** shows the diff of a task. A Markdown file also has **Preview**: the new file as a page, with what is new or changed marked and a note where lines were removed. HTML in it is shown as text and pictures are only named, so nothing in the file stays hidden from you or is loaded. Nothing reaches your project until you choose **Apply to project**. **Review with** has another account of the workspace look at the changes first; **Dismiss** takes the task off the approval list and keeps the changes; after applying, **Undo** takes them out again unless the same lines were edited since.

![The changes of a task, with review, dismiss and apply](screenshots/changes.jpg)

**Files** shows the copy the task works in, as a tree. Changed files are marked, and the file you pick opens beside it; in a narrow panel it takes the place of the list, and the button at the top brings the list back. Markdown files open as a page, with **Source** for the text itself, and a link to another file of the copy opens that file. It is for reading; the copy is not changed from here.

![The files of a task's copy](screenshots/files.jpg)

**Terminal** is a shell in the container of the account that ran the task, in the folder of that task. What you change there shows up under Changes, like the agent's own edits. What you type is not recorded.

![A shell in the container of an account](screenshots/terminal.jpg)

Files, Terminal and Changes belong to one task. When a chat has several, choose under **Open in the container of** which one the next tab is for. **For you** lists what in this chat waits for you.

## Tasks: what waits for you

The number next to **Tasks** in the menu is everything that waits for you. Everything is in one list; the buttons above it show one kind at a time, and **Settled** shows what you already dealt with.

![Tasks: decisions with a suggested answer, a job to do by hand and changes to approve](screenshots/tasks.jpg)

- **Decisions.** A question that only you can answer, with the answer the asker suggests. **Approve the suggestion** takes it as it is; or write your own and choose **Save what I wrote**. The answer goes back to the chat that asked, and the work goes on from there. Questions on urgent and high cards are marked _Blocks other work_.
- **To do by hand.** Work only a person can do: a key on a server, an account to create. The steps are written out. Choose **Done** when it is done, or **I cannot do this** with a note.
- **Changes to approve.** Tasks whose changes are not in your project yet, with a short summary. **Review** opens the task over the page: what the agent reports, every changed line with the files listed beside it, and **Apply to project**, **Dismiss**, a review by another account and **Ask for changes in the chat** below. That leads to the chat the task came from, where you tell the coordinator what should be different. Close it and you are back in the list. A task opens the same way from a card, from Agents and from Notifications.
- **Access requests.** Agents of other people that ask for a board; see [below](#other-peoples-agents-on-a-board).

Every item names the workspace and the chat it came from, and links to it.

**Review** opens a task like this, here with the preview of a Markdown file:

![Reviewing a task over the page, with what changed marked](screenshots/review.jpg)

## The board

Each workspace has a board. A card is one thing to follow: a request, a failure a test bot reported, a question. The chips above the lanes switch the workspace and show one project at a time.

![The board of a workspace, with its six lanes](screenshots/board.jpg)

- **Lanes.** Inbox, Needs your decision, Ready, In progress, To review and Done. Drag a card, or let it move: it goes to _In progress_ when a task starts for it, to _To review_ when a result waits for you, and to _Done_ when you apply the changes. A task that failed brings its card to _Needs your decision_.
- **Card standard.** Each board has card types with a template each, the names of its lanes and a few rules. Change them per workspace under **Card standard**. A new card starts from the template of its type, and the coordinator fills in the same one.
- **Work starts by itself.** With a coordinator account, a card you add goes straight to the coordinator: it splits the work among the agents of that workspace, or asks you when something has to be decided first. If no work starts, the card comes back to _Needs your decision_ with the reason. Untick **Start the work now** to only keep a card, or turn it off for the whole board under **Card standard**. Applying the changes stays with you.
- **Add card** adds one yourself; **Add project** adds a folder to the workspace from here.

A card opens beside the board:

![A card that waits for a decision](screenshots/card.jpg)

- A card that waits for you shows the question and the suggested answer. **Decide** moves it on, **Decide and assign** hands it to an account right away, **Drop the card** takes it off the board. Nobody but you can move such a card.
- **Assign to an agent** starts a task for the card on an account of its workspace, with the card and your decisions as the request or with instructions of your own.
- **Where it came from** names the chat a card came out of and holds the original request, so you can read it without leaving the board. The agent gets a brief that the coordinator wrote from it, not the message itself.
- **Activity** keeps what was asked, decided and noted on the card. You can comment there, and pin the card to the menu from the three dots.

## The menu

The menu shows each workspace with its chats, and under a chat the tasks it led to.

- **Open and close.** The arrow next to a workspace, a folder or a chat opens and closes it.
- **Folders.** The plus next to a workspace adds a folder. Drag chats and pins into it, or let a folder collect the chats of one project by itself: choose the project when you create the folder.
- **Right-click a chat**, or use the three dots next to it, to rename, pin, move, archive or delete it.
- **Move a chat** with _Move to…_ or by dragging it onto a workspace, a project or a folder. A chat that has not led to work yet can go to any workspace; the coordinator then starts fresh there, so nothing it read in the old workspace comes along. A chat with tasks or cards stays in its workspace and moves between its projects and folders.
- **Archived chats** at the end of the menu lists what you archived, to read, restore or delete. Deleting a chat removes what was said in it; its tasks and the search history are kept. A chat cannot be deleted while a task of it runs or has changes that wait for you.
- **Pins.** A card, a task or a Telegram chat can be pinned from its own page and then sits under its workspace.
- **The name of a workspace** opens its board; **the pencil** opens its page with accounts, project folders and network.
- **Search every chat** goes by meaning and across languages, and a result leads to the chat or the task it is from.
- A word next to a chat says what it needs: _running_, or how many tasks wait for your approval.

No work leaves its workspace in the menu either: a pin, or a chat that led to work, only goes to places in its own workspace.

## A Telegram chat

The coordinator can follow a Telegram channel or group through a bot. Connect it under **Messaging** on the page of a workspace, with the bot's token and the chat's name or id, and choose whether it works for the whole workspace or for one project. A chat for one project stands under that project in the menu, and what is asked there starts work in that project only. Telegram is the only messaging tool so far.

The **Messaging** tab in the panel shows the chats of the workspace you are talking about, next to your own chat.

![A Telegram chat kept in Kahya, with who is heard](screenshots/telegram.jpg)

- Every message is kept, also those of people you ignore.
- Per person you decide: **Ignored** is kept and never shown to the coordinator, **Heard** is read and may be answered, **Can ask for work** may also have tasks started. The choice for someone who writes for the first time does not change the people who already wrote; **Settings** lists them by name.
- **Settings** hold the limits: whether the coordinator listens at all, whether it may write in the chat, and how many task runs a day the chat can start.
- What a chat asks for becomes cards on the board of its workspace; a task that starts from a chat always has one. A decision you give on such a card goes back to that chat.
- Each piece of work that is asked for there opens **a chat of its own** under the Telegram chat in the menu. In it you talk with the coordinator about that work: say what you do not like, and it has the right agent correct it. The panel beside it shows what the coordinator and the agents say to each other. Nothing you write there goes to Telegram, the results of what you ask there come back there, and it does not count towards the task runs a day. A card of the board gets such a chat as well once work on it starts.

![A chat about one piece of work; the panel shows what the coordinator and the agent say to each other](screenshots/work-chat.jpg)

## Other people's agents on a board

Someone else's agent can read a board of yours, or also write on it, once you allow it. It reaches that one board and nothing else.

1. Start Kahya with `KAHYA_GUEST_ADDRESS` set to the address it should listen on, for example `127.0.0.1:4710` or an address of your VPN. That address serves the board and nothing else.
2. The other side runs `kahya board join <address> --name "Deniz, Claude Code"`. It shows a code and waits.
3. The request appears under **Tasks**. Check the code with them, choose the board, and allow reading or reading and writing.

![An agent of someone else asks for a board](screenshots/requests.jpg)

Their agent then works with the board through short scripts (`kahya api` prints what it can call, `kahya run` runs a script). A guest can add cards, change and comment on them, and put a question to you. When work starts by itself on that board, a card from a guest first asks for your approval under **Tasks**. It cannot start work, see tasks, reports, files or chats, answer a decision, or finish a card. **Connections** lists the guests, and **Revoke** ends one at once.

## Agents, skills and your own CLI

![Agents: a console of what every account writes and does](screenshots/agents.jpg)

- **Agents** shows one tile per account: the task it runs, for how long, a console with what it writes and does as it happens, and the tasks waiting behind it. Stop one task, remove one from a queue, or stop everything.
- **Skills and guardians** has a tab for each, with what every one does, when it runs and a search.
  - **Skills** are reusable instructions. Kahya picks the ones that fit a request; you can edit them or add your own.
  - **Guardians** are rules that Kahya checks after the work is done. Choose the work a guardian watches, such as **Interface** or **Backend**, and write its rules. From then on it runs after every task that changed files of that kind, fixes what breaks a rule and reports under the task. A task on which a guardian left something open says so in its status. Each guardian is an extra run on the account that did the work.
  - **Add from a zip** adds a folder with a `SKILL.md`, together with its scripts, references and assets, as a skill or as a guardian. Scripts can open pages in the Chromium of the agent image. If one with the same name exists, Kahya asks before it replaces it.
  - Leave **What does it do?** empty and Kahya has it written from the instructions: by an account of the workspace, or by the coordinator's account when it applies to all workspaces. Without one, the first sentence of the instructions is shown.
  - Drag the corner of the editor to make it larger; it opens at that size next time.
- **Connections** lets a CLI of your own, such as Claude Code or Codex in your terminal, act as the coordinator. It hands out tasks and reads reports through Kahya; see [scripting.md](scripting.md).
- **Notifications** in the menu lists the tasks that ended and what waits for you, and counts what is new since you last looked. **Notify me** on that page also shows a notification of your computer when a task ends while the page is in the background.

## Themes

![The Appearance page with the Ember theme](screenshots/appearance.jpg)

**Appearance** in the menu changes how Kahya looks: choose **Standard**, **Ember** or **Indigo**, and whether it is light, dark or follows your system.

**Add a DESIGN.md** makes a theme from a design file of your own. Kahya reads its colours, fonts and corner sizes, in any of these forms:

- tokens in the front matter: `colors:` with names such as `background`, `on-background`, `primary` and `outline`, `rounded:`, `typography:` with `fontFamily`, and `components:` with a `shell-sidebar` for a menu in a colour of its own. Names that start with `dark-` belong to the dark version.
- a list: `- **Primary** (#6366F1): Buttons and links`
- a table with the name in its first column
- CSS variables: `--primary: #6366f1;`

Colours are written as `#hex`, `rgb()` or `hsl()`. What the file does not name is worked out from the rest, and the tile says what that was. Text that would be too faint is made darker or lighter until it can be read, so a colour can differ a little from the file. Fonts are not downloaded: one is used when it is installed on your computer. The file's rules about layout and wording are not applied.

## On a phone

On a narrow screen the menu becomes a drawer behind the button at the top, and the panel takes the place of the chat while it is open.

<p>
  <img src="screenshots/mobile-chat.jpg" alt="A chat on a phone" width="300" />
  <img src="screenshots/mobile-tasks.jpg" alt="Tasks on a phone" width="300" />
</p>

## The desktop app

Installers for macOS, Windows and Linux are on the [releases page](https://github.com/kadrab/kahya/releases). The app starts the same server as the command line, with the same data, and offers a new version in its menu: **Download**, then **Restart to update**. The macOS app is not signed with an Apple certificate yet. There it opens the download instead of installing by itself, and macOS stops its first start: open it once, then choose **Open Anyway** under System Settings, Privacy & Security.

The app shows a Kahya that is already running instead of starting its own, and tells you when that one is not the app's version: quit it, for example with Ctrl+C in its terminal, and open the app again. If the app does not start, the server's output is in `~/.kahya/server.log`. [desktop.md](desktop.md) has the details.

## Good to know

- **Nothing is applied for you.** Agents work on a copy of the project. Their changes reach it when you apply them, and nothing is committed or pushed.
- **A workspace is a hard border.** An account does no work for another workspace, a chat stays with one, and a card's work runs in the card's workspace. The server and the database enforce this, not a prompt.
- **How well work is split** depends on the coordinator's model. What Kahya guarantees is where work can run, who can start it and what waits for you.
- **A chat without a workspace** has not started a task yet. Start a chat with a workspace when what you write should not sit next to a question about another one.
- **The address for guests** speaks plain HTTP. Beyond your own computer, put it behind a VPN or a tunnel that encrypts.
- **The terminal** has the login data of its account in reach, and the network limits of its workspace.
