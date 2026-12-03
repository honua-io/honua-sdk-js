using System.Diagnostics;
using System.Reflection;
using System.Text.Json;
using System.Text.RegularExpressions;
using Honua.Sdk.OgcFeatures;
using Honua.Sdk.OgcFeatures.Models;

if (args.Length != 4)
    throw new ArgumentException("Expected SERVER_ROOT COLLECTION_TITLE NULL_FIELD_LABEL PAGE_SIZE.");
var root = new Uri(args[0].TrimEnd('/') + "/");
var title = args[1];
var fieldLabel = args[2];
var pageSize = int.Parse(args[3]);
if (pageSize < 1) throw new ArgumentOutOfRangeException(nameof(pageSize));

var watch = Stopwatch.StartNew();
using var trace = new TraceHandler();
using var http = new HttpClient(trace) { BaseAddress = root, Timeout = TimeSpan.FromSeconds(45) };
using var timeout = new CancellationTokenSource(TimeSpan.FromMinutes(2));
var client = new HonuaOgcFeaturesClient(http);
var ids = new List<JsonElement>();
var pageSizes = new List<int>();
var matched = new List<long?>();
int nullNotes = 0, absentNotes = 0;
var sdk = typeof(HonuaOgcFeaturesClient).Assembly.GetCustomAttribute<AssemblyInformationalVersionAttribute>()?.InformationalVersion;
var dotnet = Environment.Version.ToString();
try
{
    var collection = await FindCollection(client, title, timeout.Token);
    var field = await FindQueryable(client, collection.Id, fieldLabel, timeout.Token);
    var identifier = Regex.IsMatch(field, "^[A-Za-z_][A-Za-z0-9_]*$")
        ? field
        : "\"" + field.Replace("\"", "\"\"") + "\"";
    var filter = identifier + " IS NULL";
    var query = new OgcItemsParams { Filter = filter, FilterLang = "cql2-text", Limit = pageSize };
    bool nextAdvertised = false;
    await foreach (var page in client.GetItemsPagesAsync(collection.Id, query, timeout.Token))
    {
        var rows = page.Features ?? throw new InvalidDataException("Missing features array.");
        pageSizes.Add(rows.Count);
        matched.Add(page.NumberMatched);
        nextAdvertised = page.Links?.Any(link => link.Rel == "next") == true;
        foreach (var row in rows)
        {
            if (row.Id is not JsonElement id || id.ValueKind is not (JsonValueKind.Number or JsonValueKind.String))
                throw new InvalidDataException("Missing or invalid GeoJSON feature id.");
            if (row.Properties?.TryGetValue(field, out var note) == true)
            {
                if (note.ValueKind != JsonValueKind.Null)
                    throw new InvalidDataException("Server returned a non-null note for the null filter.");
                ++nullNotes;
            }
            else ++absentNotes;
            ids.Add(id.Clone());
        }
    }
    if (matched.Any(total => total is not null && total != ids.Count))
        throw new InvalidDataException("Returned count differs from the advertised numberMatched.");
    Console.WriteLine(JsonSerializer.Serialize(new { success = true, sdk, dotnet, mode = "ogc", title = collection.Title,
        collection = collection.Id, field, filter, pageSize, pageSizes, numberMatched = matched, lastYieldedPageAdvertisedNext = nextAdvertised, nullNotes, absentNotes,
        calls = trace.Calls, elapsedMs = watch.Elapsed.TotalMilliseconds, ids }));
    return 0;
}
catch (Exception e)
{
    Console.WriteLine(JsonSerializer.Serialize(new { success = false, sdk, dotnet, calls = trace.Calls,
        elapsedMs = watch.Elapsed.TotalMilliseconds, exception = e.GetType().Name, e.Message, pageSizes,
        numberMatched = matched, partialIds = ids }));
    return 1;
}

static async Task<OgcCollection> FindCollection(HonuaOgcFeaturesClient client, string title, CancellationToken token)
{
    var collections = await client.ListCollectionsAsync(token);
    var matches = collections.Where(c => string.Equals(c.Title, title, StringComparison.OrdinalIgnoreCase)).ToArray();
    if (matches.Length != 1)
        throw new InvalidDataException($"Found {matches.Length} exact title matches among {collections.Count} advertised collections.");
    return matches[0];
}

static async Task<string> FindQueryable(HonuaOgcFeaturesClient client, string collectionId, string fieldLabel, CancellationToken token)
{
    var schema = await client.GetQueryablesAsync(collectionId, token);
    var properties = schema.Properties ?? throw new InvalidDataException("Missing queryable properties.");
    var normalizedLabel = Normalize(fieldLabel);
    var matches = properties.Where(entry => Normalize(entry.Key) == normalizedLabel ||
        (entry.Value.TryGetProperty("title", out var label) && label.ValueKind == JsonValueKind.String &&
            Normalize(label.GetString()!) == normalizedLabel)).Select(entry => entry.Key).ToArray();
    if (matches.Length != 1)
        throw new InvalidDataException($"Found {matches.Length} matches for field label among {string.Join(", ", properties.Keys)}.");
    return matches[0];
}

static string Normalize(string value) => string.Concat(value.Where(char.IsLetterOrDigit)).ToLowerInvariant();

sealed class TraceHandler() : DelegatingHandler(new HttpClientHandler { AllowAutoRedirect = false })
{
    public int Calls { get; private set; }
    protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
    {
        int call = ++Calls;
        var timer = Stopwatch.StartNew();
        var uri = request.RequestUri!;
        try
        {
            var response = await base.SendAsync(request, cancellationToken);
            Console.Error.WriteLine(JsonSerializer.Serialize(new { call, method = request.Method.Method, path = uri.PathAndQuery, status = (int)response.StatusCode, elapsedMs = timer.Elapsed.TotalMilliseconds }));
            return response;
        }
        catch (Exception ex)
        {
            Console.Error.WriteLine(JsonSerializer.Serialize(new { call, method = request.Method.Method, path = uri.PathAndQuery, error = ex.GetType().Name, elapsedMs = timer.Elapsed.TotalMilliseconds }));
            throw;
        }
    }
}
