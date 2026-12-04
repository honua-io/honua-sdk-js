using System.Globalization;
using System.Net;
using System.Text.Json;
using Honua.Sdk.Processes;
using Honua.Sdk.Processes.Exceptions;
using NetTopologySuite.Geometries;
using NetTopologySuite.IO;

if (args.Length != 5 || (args[4] != "buffer" && args[4] != "conflicting-crs"))
    throw new ArgumentException("Expected loopback origin, key file, case file, new artifact path and mode.");
var origin = new Uri(args[0]);
if (origin.Scheme != "http" || origin.Host != "127.0.0.1" || origin.PathAndQuery != "/" || origin.UserInfo.Length > 0)
    throw new ArgumentException("Expected a local fixture origin.");
using var client = new HttpClient(new HttpClientHandler { AllowAutoRedirect = false }) { BaseAddress = origin };
client.DefaultRequestHeaders.Add("X-API-Key", (await File.ReadAllTextAsync(args[1])).Trim());
using var fixture = JsonDocument.Parse(await File.ReadAllBytesAsync(args[2]));
var x = fixture.RootElement.GetProperty("x").GetDouble();
var y = fixture.RootElement.GetProperty("y").GetDouble();
var radius = fixture.RootElement.GetProperty("radius").GetDouble();
if (!double.IsFinite(x) || !double.IsFinite(y) || !double.IsFinite(radius) || radius <= 0)
    throw new ArgumentException("Expected a finite point and a positive radius.");

const string processId = "geometry.buffer";
var sdk = new HonuaProcessesClient(client);
var catalog = await sdk.ListProcessesAsync();
if (!catalog.Processes.Any(process => process.Id == processId))
    throw new InvalidDataException("Buffer missing from the live catalog.");
var description = await sdk.GetProcessAsync(processId);
if (description.Id != processId || !new[] { "wkb", "srid", "distance", "geodesic" }.All(description.Inputs.ContainsKey))
    throw new InvalidDataException("Unexpected process description.");

var conflict = args[4] == "conflicting-crs";
var point = new GeometryFactory(new PrecisionModel(), conflict ? 4326 : 3857).CreatePoint(new Coordinate(x, y));
var wkb = new WKBWriter(ByteOrder.LittleEndian, handleSRID: conflict).Write(point);
var inputs = new Dictionary<string, JsonElement>
{
    ["wkb"] = JsonSerializer.SerializeToElement(Convert.ToBase64String(wkb)),
    ["srid"] = JsonSerializer.SerializeToElement("3857"),
    ["distance"] = JsonSerializer.SerializeToElement(radius.ToString("R", CultureInfo.InvariantCulture)),
    ["geodesic"] = JsonSerializer.SerializeToElement("false")
};
var job = await sdk.SubmitJobAsync(processId, inputs);
if (string.IsNullOrEmpty(job.JobId) || job.Status != "accepted")
    throw new InvalidDataException("Expected an accepted asynchronous job.");
try
{
    var terminal = await sdk.WaitForTerminalAsync(job.JobId, TimeSpan.FromSeconds(30), TimeSpan.FromMilliseconds(150));
    if (conflict || terminal.Status != "successful" || terminal.ProcessId != processId)
        throw new InvalidDataException("Unexpected terminal job state.");
    var outputs = (await sdk.GetJobResultsAsync(job.JobId)).Outputs;
    var member = outputs["outputFeatureLayer"];
    if (outputs.Count != 1 || member.GetProperty("mediaType").GetString() != "application/geo+json")
        throw new InvalidDataException("Unexpected process result.");
    using var file = new FileStream(args[3], FileMode.CreateNew);
    await JsonSerializer.SerializeAsync(file, member.GetProperty("value"));
    Console.WriteLine(JsonSerializer.Serialize(new { jobId = job.JobId, accepted = job.Status, terminal = terminal.Status }));
}
catch (HonuaProcessesException ex) when (conflict && ex.JobId == job.JobId && ex.StatusCode == HttpStatusCode.UnprocessableEntity)
{
    var observed = await sdk.GetJobAsync(job.JobId);
    if (observed.JobId != job.JobId || observed.ProcessId != processId || observed.Status != "failed")
        throw;
    Console.WriteLine(JsonSerializer.Serialize(new { jobId = job.JobId, accepted = job.Status, terminal = observed.Status }));
}
