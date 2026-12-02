export interface StoryChapter {
  readonly id: string;
  readonly title: string;
  readonly body: string;
  readonly milestoneIndex: number;
  readonly center: readonly [number, number];
  readonly zoom: number;
  readonly swipeActive: boolean;
  readonly drawerOpen: boolean;
}

export const LAHAINA_STORY_CHAPTERS: readonly StoryChapter[] = [
  {
    id: "baseline",
    title: "West Maui & Lahaina Baseline",
    body: "Explore the West Maui coastline from Mauna Kahālāwai to Lahaina Harbor using open-data cartography and illustrative multi-date satellite imagery. Pan and zoom freely at any step.",
    milestoneIndex: 0,
    center: [-156.6825, 20.8783],
    zoom: 13.0,
    swipeActive: false,
    drawerOpen: false,
  },
  {
    id: "timeline",
    title: "Multi-Date Satellite Timeline",
    body: "Scrub or play the timeline below to step through five illustrative Sentinel-2 L2A acquisition dates from July 2023 through August 2025 as vegetation and coastal indicators evolve.",
    milestoneIndex: 2,
    center: [-156.6795, 20.8795],
    zoom: 13.4,
    swipeActive: false,
    drawerOpen: false,
  },
  {
    id: "swipe",
    title: "Before / After Imagery Swipe",
    body: "Drag the vertical curtain across Lahaina Harbor and Front Street to compare the July 2023 baseline against the active milestone scene directly on the live map.",
    milestoneIndex: 4,
    center: [-156.6788, 20.8745],
    zoom: 13.9,
    swipeActive: true,
    drawerOpen: false,
  },
  {
    id: "recovery",
    title: "Canopy & Corridor Recovery",
    body: "Inspect live NDVI recovery indices and corridor progress charts synchronized with the temporal slider and layer visibility controls.",
    milestoneIndex: 4,
    center: [-156.6815, 20.8812],
    zoom: 13.3,
    swipeActive: false,
    drawerOpen: true,
  },
];
