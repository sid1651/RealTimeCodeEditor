# kodikos

Add components from the [Kodikos](https://kodikos.onrender.com) Community to your project.

```bash
npx kodikos add dashboard/siddhu
```

Every component published in Kodikos Community has a unique code, `name/author`.
You'll find it, with a copy button, on the component's page.
The command downloads the component's files into `kodikos/<name>/` in the current folder.

## Commands

```bash
npx kodikos add <code> [more codes]   # write the files into your project
npx kodikos info <code>               # show what a component contains
```

A component page link or its room id works in place of the code.

## Options

| Option | |
| --- | --- |
| `-d, --dir <path>` | Folder to write into (default `kodikos/<name>`) |
| `-o, --overwrite` | Replace files that already exist (they're skipped otherwise) |
| `--dry-run` | List the files without writing anything |
| `--api <url>` | Another Kodikos server (or set `KODIKOS_API_URL`) |

The CLI never installs packages for you. If a component uses npm packages, it prints the
`npm install` command to run.

Needs Node 18 or newer.
