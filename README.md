![KinOS](.github/header.png)

# Your family, all in one view

KinOS turns a GEDCOM file into a family tree you can explore and edit, right in your browser. It's free, open source and unlimited, needs no account, and never uploads your data.

**[Try it at kinos.ashery.me](https://kinos.ashery.me/)**

![A fan chart with seven generations of ancestors](docs/fan.webp)

## Why KinOS

- **See generations at a glance.** The fan chart puts your ancestors around you, with a color for each grandparent's branch.
- **Follow the whole family.** Switch to the family tree for siblings, partners, cousins and children.
- **Meet the person behind the name.** Every card brings together life events, family, sources and notes.
- **Find anyone fast.** Search by name or year.
- **Add what you know.** Add relatives from the tree, correct names, events and sources, and undo any edit.

![A family tree with a person's card open](docs/tree.webp)

## Your family stays yours

Family history is personal, so KinOS has no server to send it to. Your file is read on your computer, and your tree is kept in your browser.

Your work is not locked in, either. Save it as a standard GEDCOM file and take it to any program that reads one. Edits change only the lines they are about, so details that KinOS does not show are kept too.

## Start your tree

1. **Research your family with an AI agent.** Tell your agent what you know, and ask it for a GEDCOM file.
2. **Open it in KinOS.** Drop the `.ged` file on the home page.
3. **Choose who is at the center,** and explore.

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
