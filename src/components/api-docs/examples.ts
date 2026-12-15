import type { Endpoint } from "@/lib/public-api/contract";

export const languages = ["cURL", "JavaScript", "Python", "PHP", "Go", "Java", "C#", "Ruby", "Rust", "HTTP"];
export function buildUrl(origin: string, e: Endpoint, values: Record<string, string>) {
  let path = e.path;
  const query = new URLSearchParams();
  for (const key of Object.keys(e.params)) {
    const value = values[key]?.trim();
    if (path.includes("{" + key + "}")) {
      if (value && value !== "." && value !== "..") path = path.replace("{" + key + "}", encodeURIComponent(value));
    } else if (value) query.set(key, value);
  }
  return origin + "/api/v1" + path + (query.size ? "?" + query.toString() : "");
}
export function sample(lang: string, url: string) {
  // Encode apostrophes left unescaped by encodeURIComponent before interpolating into shell strings.
  const safe = url.replaceAll("'", "%27");
  const literal = JSON.stringify(safe);
  switch (lang) {
    case "JavaScript":
      return [
        "const response = await fetch(" + literal + ");",
        "const body = await response.json();",
        "if (!response.ok) throw new Error(body.message);",
        "console.log(body.data);",
      ].join("\n");
    case "Python":
      return [
        "import requests",
        "",
        "response = requests.get(" + literal + ", timeout=10)",
        "response.raise_for_status()",
        "print(response.json()['data'])",
      ].join("\n");
    case "PHP":
      return [
        "<?php",
        "$url = '" + safe + "';",
        "$body = file_get_contents($url);",
        "print_r(json_decode($body, true)['data']);",
      ].join("\n");
    case "Go":
      return [
        "package main",
        "",
        "import (",
        '  "io"',
        '  "net/http"',
        '  "os"',
        ")",
        "",
        "func main() {",
        "  res, err := http.Get(" + literal + ")",
        "  if err != nil { panic(err) }",
        "  defer res.Body.Close()",
        "  io.Copy(os.Stdout, res.Body)",
        "}",
      ].join("\n");
    case "Java":
      return [
        "import java.net.URI;",
        "import java.net.http.*;",
        "",
        "class Main {",
        "  public static void main(String[] args) throws Exception {",
        "    var uri = URI.create(" + literal + ");",
        "    var req = HttpRequest.newBuilder(uri).GET().build();",
        "    var res = HttpClient.newHttpClient().send(req, HttpResponse.BodyHandlers.ofString());",
        "    System.out.println(res.body());",
        "  }",
        "}",
      ].join("\n");
    case "C#":
      return [
        "using System;",
        "using System.Net.Http;",
        "",
        "using var client = new HttpClient();",
        "Console.WriteLine(await client.GetStringAsync(" + literal + "));",
      ].join("\n");
    case "Ruby":
      return [
        "require 'net/http'",
        "require 'json'",
        "uri = URI('" + safe + "')",
        "puts JSON.parse(Net::HTTP.get(uri))['data']",
      ].join("\n");
    case "Rust":
      return [
        "// reqwest with feature: blocking",
        "fn main() -> Result<(), reqwest::Error> {",
        "    let res = reqwest::blocking::get(" + literal + ")?;",
        '    println!("{}", res.error_for_status()?.text()?);',
        "    Ok(())",
        "}",
      ].join("\n");
    case "HTTP": {
      const u = new URL(safe);
      return ["GET " + u.pathname + u.search + " HTTP/1.1", "Host: " + u.host, "Accept: application/json"].join(
        "\n",
      );
    }
    default:
      return "curl -sS '" + safe + "' \\\n  -H 'Accept: application/json'";
  }
}
