# gateway-proof

[![Daily](https://github.com/Veynode/gateway-proof/actions/workflows/daily.yml/badge.svg)](https://github.com/Veynode/gateway-proof/actions/workflows/daily.yml)

The devices of a [Veynode](https://github.com/Veynode/veynode) account meet at a gateway. It is made so that whoever runs it cannot read what they say to each other, and cannot use the computers. [What a gateway can do to you](https://github.com/Veynode/veynode/blob/main/.github/GATEWAY.md) has the attacks that were tried on that, and **what it does not protect from**. Read that first.

Those attacks run on the source. This repository looks each day at whether the source is also what everybody gets:

| | What it does |
| --- | --- |
| **Program** | Gets the newest version from npm, has npm verify its signed provenance, and reads there which commit it was built from |
| **Attacks** | Gets the source of that commit, and runs [its test](https://github.com/Veynode/veynode/blob/main/apps/node/src/main/hostile-gateway.test.ts): a hostile gateway against real computers |
| **Page** | Builds the web app from the commit that it last went out from, and compares every file with what app.veynode.com answers |

**[What it found, day by day](RESULTS.md).** ✅ is as it should be, ❌ is not, and ❔ could not be found out, such as when an address did not answer.

## Do it yourself

It takes about a minute, and needs [Bun](https://bun.sh), git and npm, but no account and no key:

```bash
git clone https://github.com/Veynode/gateway-proof && cd gateway-proof && bun check.ts
```

All of it is in [check.ts](check.ts), and it uses nothing from here but itself. To have it run each day without us, fork this repository and turn on its Actions.

## What this does not show

- **What others got.** It is what one computer of GitHub's got at one time. A server can answer somebody else otherwise. The more people run this, the harder that is to hide.
- **The gateway itself.** Nobody can see from outside what runs on a server. The attacks take the worst for granted: a gateway that keeps everything and lies.
- **More than the web app's files.** The install scripts and pages are among them. What the gateway answers to requests is not.
- **An audit.** The tests and this check are by the people who make Veynode. Nobody independent has looked at them yet. If you find a way in, [tell us](https://github.com/Veynode/veynode/blob/main/.github/SECURITY.md).

A ❌ under Page does not have to be an attack: the list of releases names the commit, so a page that went out in another way shows up here too. It is for us to explain, and stays in the list.

[MIT](LICENSE)
