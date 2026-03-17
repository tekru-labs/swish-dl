# Contributing

Thank you for your interest in contributing to `swish-dl`!

## Getting started

1. Fork the repository and clone your fork:
   ```bash
   git clone https://github.com/tekru-labs/swish-dl.git
   cd swish-dl
   npm install
   ```
2. Create a feature branch:
   ```bash
   git checkout -b feat/my-improvement
   ```
3. Make your changes, then run a quick sanity check:
   ```bash
   node index.js --help
   ```
4. Commit with a short, descriptive message:
   ```bash
   git commit -m "feat: add parallel file downloads"
   ```
5. Push and open a Pull Request against `main`.

## Guidelines

- Keep PRs focused — one feature or fix per PR.
- Match the existing code style (no transpiler, plain CommonJS, Node ≥ 18).
- Do not commit `node_modules/` or any downloaded files.
- If you add a new option or change behaviour, update the `README.md`.

## Reporting bugs

Open an issue at <https://github.com/tekru-labs/swish-dl/issues> and include:
- The exact command you ran
- The error message / unexpected behaviour
- Your Node.js version (`node --version`)
