![KinOS](.github/header.png)

# Your family, all in one view

KinOS turns a folder of family research, a GEDCOM file with its photos and documents, into a family tree you can explore and edit, right in your browser. It's free, open source and unlimited, needs no account, and never uploads your data.

**[Try it at kinos.ashery.me](https://kinos.ashery.me/)**

![A fan chart with seven generations of ancestors](docs/fan.webp)

## Why KinOS

- **See generations at a glance.** The fan chart puts your ancestors around you, with a color for each grandparent's branch.
- **Follow the whole family.** Switch to the family tree for siblings, partners, cousins and children.
- **Meet the person behind the name.** Every card brings together life events, family, photos, sources with their documents, and notes.
- **Find anyone fast.** Search by name or year.
- **Research with an AI agent.** Your agent and KinOS work on the same folder. When the agent saves something new, load it with one click.
- **Add what you know.** Add relatives from the tree, correct names, events and sources, and undo any edit.

![A family tree with a person's card open](docs/tree.webp)

## Your family stays yours

Family history is personal, so KinOS has no server to send it to. Your files are read on your computer, and your tree is kept in your browser. KinOS does not download anything your tree links to.

Your work is not locked in, either. It is a standard GEDCOM file in a normal folder, which you can take to any program that reads one. Edits change only the lines they are about, so details that KinOS does not show are kept too.

## Start your tree

1. **Research your family with an AI agent.** Copy the prompt from the home page, and tell your agent what you know.
2. **Open the folder in KinOS.** A single `.ged` file or a `.zip` works too.
3. **Choose who is at the center,** and explore.

```
Levi family/
  Levi family.ged
  media/            photos and documents
  backup/           the file as it was before KinOS first saved it
```

Does your file link to photos online, as exports from family tree sites often do? KinOS gives you a prompt that asks your agent to download them into `media/`.

KinOS can save straight to a folder in Chrome and Edge on a computer. In other browsers, it saves a ZIP file with everything in it.

What you tell the agent goes to its provider, not to KinOS. Agents can get things wrong, so check the sources it gives you.

## Run it

```bash
bun install
bun run dev      # http://localhost:5173
bun run check    # format, lint, types and tests
bun run build    # a static site in dist/
```

## Contributing

Issues and pull requests are welcome. Run `bun run check` before you send a change.

## Credits

Inspired by the family tree app [@TylerJBeauchamp showed on X](https://x.com/TylerJBeauchamp/status/2135126507156906114). KinOS is a separate project with its own code. Built with [React Flow](https://reactflow.dev), [shadcn/ui](https://ui.shadcn.com) and [TanStack Router](https://tanstack.com/router).

## License

[MIT](LICENSE).
