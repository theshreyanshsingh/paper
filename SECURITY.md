# Security

## Reporting a vulnerability

Please report security vulnerabilities to the maintainers privately (open a GitHub Security Advisory for this repository if enabled, or contact maintainers as documented in the repo). Do not file public issues for unfixed critical vulnerabilities.

## Scope

- **Multi-tenancy / workspace isolation** is a core concern: report any case where a user can read or write another workspace’s data.
- The Chrome extension and Workers API are untrusted input surfaces: report injection, token leaks, and auth bypasses.

## Threat model (summary)

- Attackers may control meeting audio content (prompt injection) and user-provided text to the agent. Mitigations: tool allowlists, workspace scoping, and operator-configured model policies.
- Self-hosters are responsible for their network, keys, and TLS termination.
