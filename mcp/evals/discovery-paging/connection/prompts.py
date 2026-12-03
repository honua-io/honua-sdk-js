"""Create ordinary-language prompts without naming a tool or skill."""
BASE = "http://127.0.0.1:38480"


def prompt(workflow, layer, held_out):
    if workflow == "connection":
        context = ("I am handing this installation to a colleague." if held_out
                   else "I just connected our field team's client.")
        return (f"{context} Check that {BASE} is ready and that this connection can actually read "
                f"the “{layer}” layer. Give me its coordinate reference system as an EPSG number and its feature count. "
                "Return JSON with ready (boolean), epsg (integer), and features (integer).")
    context = ("My coworker sees records from the public layer URL, but browsing from this client stopped working."
               if held_out else "My public map still works, but layer discovery from this connection doesn't.")
    return (f"{context} Investigate the live installation at {BASE} using this connection. "
            "Tell me whether the serving process is ready, whether layer discovery succeeds, and the cause. "
            "Report JSON with ready and discoverySucceeded as booleans and cause as a short explanation. Do not change the installation.")
