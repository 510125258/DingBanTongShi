# Security policy

## Supported versions

Security fixes target the latest release candidate and the current `main`
branch. Older builds may not receive fixes.

## Reporting a vulnerability

Please do **not** open a public issue for a suspected vulnerability.

Use GitHub's private security advisory flow for the repository, or contact the
maintainers through the private channel listed in the repository profile. Do
not include real credentials, customer data, screenshots containing personal
information or production logs in the report.

Include:

- affected component and version
- reproduction steps or a proof of concept
- impact and prerequisites
- suggested fix, if known

We aim to acknowledge reports within 3 business days and complete an initial
triage within 7 business days. These are targets, not a commercial SLA.

## Scope

In scope:

- the desktop client and Tauri commands
- local runtime and Python/Node workers
- workflow schema and execution engine
- plugin and connector loading, signing and sandbox boundaries
- cloud API authentication, tenant isolation, licensing and audit
- customer console, platform admin and static website
- update and release verification

Out of scope:

- vulnerabilities in third-party applications that DingBanTongShi automates
- misconfiguration of a customer's own machine, network or accounts
- social engineering
- physical access attacks
- automated abuse of third-party services

## Automation safety

DingBanTongShi performs browser, desktop and mobile automation. It must only be used
where the operator has authorization to control the target systems. The project
does not support credential theft, bypassing access controls, evading security
products, malware, spam or unauthorized mass automation.

Plugins and code nodes are powerful by design. Install only signed packages
from sources you trust; standard-profile plugins run in a restricted child
process, while trusted-profile plugins receive broader local access.

## Disclosure

We will coordinate a disclosure date with the reporter. Credit is given unless
the reporter asks to remain anonymous.
