import root from '../../../../package.json';

// The release, bumped in the release PR beside the changelog (docs/guides/git-flow.md). Built into
// the bundle, so it changes only when a release does, and the production workflow refuses a tag that
// doesn't match it.
export const APP_VERSION: string = root.version;
