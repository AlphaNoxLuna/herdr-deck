# Security

Report a security problem privately through
[GitHub's security advisories](https://github.com/AlphaNoxLuna/herdr-deck/security/advisories/new),
not in an issue or a pull request.

Say what is affected, how to reproduce it, and what it lets someone do. Include the commit you
installed (`git rev-parse --short HEAD`) and your Herdr version (`herdr-app --version`). Remove
keys, hostnames and anything private first.

Deck runs with your user's permissions inside Herdr. It runs shell commands on your machines,
opens SSH tunnels, starts headless browsers and reads your agents' session logs. Problems in
those paths are the ones worth reporting, for example a crafted file name, log line or URL that
leads to a command running.

Only the latest commit on `main` is supported: a fix lands there.
