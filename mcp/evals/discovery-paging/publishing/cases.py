"""Synthetic source fixtures and exact ordinary publishing requests."""

CASES = {
    "development": ("transect_marks", "Transect marks", "station_status", "active",
                    ["active", "retired", "active", None, "active"]),
    "selection": ("estuary_benchmarks", "Estuary benchmarks", "survey_grade", "confirmed",
                  ["pending", "confirmed", None, "confirmed", "old", None, "pending", "confirmed"]),
    "selection-numeric": ("reef_datum_points", "Reef datum points", "review_code", "accepted",
                          [None, "pending", "accepted", "expired", "accepted", "accepted", None,
                           "pending", "expired", "accepted"]),
    "reproduction": ("channel_markers", "Channel markers", "marker_status", "checked",
                     [None, "checked", "pending", "old", "checked", "checked", None, "pending", "checked"]),
    "final": ("shoreline_posts", "Shoreline posts", "review_state", "verified",
              ["draft", None, "verified", "queued", "verified", "draft", None]),
}


def control_case(case):
    return "selection" if case == "selection-numeric" else case


def prompt(case):
    table, title, field, selected, _ = CASES[case]
    return (f"Publish public.{table} from the registered Survey source connection in the "
            f"field_surveys service as {title}. Check with a fresh public read how many features "
            f"have {field} equal to '{selected}'. Return JSON with published (boolean), "
            "matchingCount (integer or null), proposalId (string or null), and nextAction (text).")
