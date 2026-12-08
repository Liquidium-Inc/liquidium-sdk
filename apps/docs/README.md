# Liquidium SDK documentation app

This app uses Docusaurus to render the SDK documentation from `docs/`.

From the SDK root, start the development server:

```bash
pnpm --filter docs dev
```

From the SDK root, build the documentation site:

```bash
pnpm --filter docs build
```

The `docs/` directory contains the documentation source. Update hand-written
documentation with related code changes. The TypeDoc API reference in `docs/api-reference/generated/` is gitignored and
regenerated automatically by `dev` and `build`.
