# Changelog

All notable user-facing changes to ChronoGeoLab are documented here.

## Unreleased

## 1.1.0-beta.2 — 2026-12-26

- Desktop builds now target Windows x64 and Apple silicon Macs running macOS 15 or later.
- Added polygon exposure to Cube and Prism results, including coverage,
  per-person duration weights, continuous potential dwell weights, UTC slices,
  a simulated Toronto example and CSV exports.
- Shared the estimator with the standalone Python SDK. Added
  `POST /api/v1/exposure/polygons` and retained `user_id` on Cube segments.
- Integrated the Windows single-file portable fix, adaptive driving road
  search and time-weighted and person-normalized STKDE with slice comparisons.

## 1.1.0-beta.1 — 2026-12-13

- Added a Windows x64 installer and portable ZIP, plus separate macOS 15+ disk
  images for Apple silicon and Intel. See the [desktop notes](desktop/RELEASE.md).
- Added single-ID selection alongside group visualizations and a downloadable
  Python example for comparing groups from quality and exposure reports.
- Added project backup and restore, PNG exports and interactive HTML maps.
- Updated the prism explorer to use two timed anchors and a road network.
  Legacy classic and PASTA configurations must be recreated.

## 1.0.1 — 2026-07-22

### Fixed

- Restored backend startup by making the road-network prism self-contained;
  v1.0.0 referenced a Python module that was missing from the release.
- Made Playwright start the Flask API as well as Vite, so the tested workflow
  matches the current `backend_only` execution policy.
- Corrected setup, architecture, environment, privacy, and update documentation
  to reflect that all analysis tools currently require the backend.

### Changed

- Added release validation before Docker images can be published and added both
  plain and `v`-prefixed semantic-version image tags.
- Updated the frontend build and CI runtime to supported Node.js 24.
- Removed unused frontend packages and refreshed locked dependencies to reduce
  known security advisories.
- Aligned package metadata and citation information on version 1.0.1 and the MIT
  license.
