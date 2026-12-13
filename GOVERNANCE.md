# Governance

## Maintainers

Maintainers are listed in the repository's GitHub organization/team and are
responsible for:

- reviewing and merging pull requests
- triaging issues and security reports
- release management and supported versions
- protecting the open-source license and trademark
- enforcing the code of conduct

Maintainer changes are agreed by the current maintainers and recorded in the
repository.

## Decision making

- Small changes use normal pull-request review and lazy consensus.
- Large changes (workflow schema, engine semantics, public API, licensing or
  security boundaries) require an issue or ADR with a review period.
- Security fixes may be prepared privately and disclosed after a fix is
  available.
- Product roadmap decisions are made in public issues and ADRs; hosting,
  support and other commercial services do not change the Apache-2.0 license
  of the code in this repository.

## Contribution terms

Contributions are accepted under the Apache License 2.0 and the Developer
Certificate of Origin (DCO). Sign off every commit with `git commit -s`.
There is no CLA for Apache-2.0 contributions.

Do not contribute code copied from a project with an incompatible license.
Discuss large dependencies before adding them.

## Releases

- Semantic versioning for the workflow schema and public packages.
- Release notes list breaking changes and migration steps.
- Public releases are tagged and published with checksums, SBOM and provenance.
- The `main` branch must stay buildable and pass CI.
- All applications and packages in this repository share the Apache-2.0 license.

## License and scope

The license and scope are documented in [README.md](README.md) and
[NOTICE](NOTICE). Changing the license requires an ADR and contributor consent.

## Trademark

The Apache-2.0 license does not grant permission to use the DingBanTongShi name,
logo or visual identity. Forks must follow the trademark policy once published.
