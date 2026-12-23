/** Names, texts and coordinates of one demo. An application brings its own. */
const DEMO_TERMS =
  /\b(?:tmk|unitId|assetId|inRestrictedZone|__honuaAlert)\b|parcels, zones|monitored geofences|-156\.\d+|\b20\.82\b/gi;

export const findDemoTerms = (source) => [...new Set(source.match(DEMO_TERMS))];
