using System.Reflection;
using System.Text.Json;
using Honua.Sdk.Admin;
using Honua.Sdk.Admin.Models;

var input = await JsonSerializer.DeserializeAsync<Publication>(Console.OpenStandardInput(), JsonSerializerOptions.Web)
    ?? throw new InvalidDataException("Missing publication request");
var origin = new Uri(input.BaseUrl);
if (!origin.IsLoopback)
    throw new InvalidDataException("The disposable publication fixture must be on loopback");

using var http = new HttpClient(new HttpClientHandler { AllowAutoRedirect = false }) { BaseAddress = origin };
http.DefaultRequestHeaders.Add("X-API-Key", input.Key);
var target = new PublishLayerRequest
{
    Schema = "public",
    Table = input.Table,
    LayerName = input.Title,
    PrimaryKey = "id",
    GeometryColumn = "geom",
    ServiceName = "field_surveys",
    StorageMode = "source"
};
var receipt = await new HonuaAdminClient(http).PublishLayerAsync(input.ConnectionId, target);
var matches = receipt.Enabled && receipt.ServiceName == target.ServiceName &&
    receipt.Table == target.Table && receipt.LayerName == target.LayerName &&
    receipt.Schema == target.Schema && receipt.PrimaryKey == target.PrimaryKey;
var assembly = typeof(HonuaAdminClient).Assembly;
var version = assembly.GetCustomAttribute<AssemblyInformationalVersionAttribute>()!.InformationalVersion;
Console.WriteLine(JsonSerializer.Serialize(new { matches, versions = new Dictionary<string, string>
{
    [assembly.GetName().Name!] = version
} }));

internal record Publication(string BaseUrl, string Key, string ConnectionId, string Table, string Title);
