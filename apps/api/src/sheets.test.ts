// Google Sheet links as rows: the CSV address, redirects, sharing errors, the cache, and the route's tenant checks.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Workspace } from "@workforce/shared";
import { lookupRow, readSheet, SheetError, sheetCsvUrl } from "./sheets.ts";
import { adminOf, deleteOrgs, memberOf, newOrg, testApp } from "./testing.ts";

const orgA = newOrg();
const orgB = newOrg();
let app: Awaited<ReturnType<typeof testApp>>;

before(async () => {
  app = await testApp();
  await app.ready();
});
after(async () => {
  await app.close();
  await deleteOrgs(orgA, orgB);
});

const csv = (body: string, status = 200, type = "text/csv") => new Response(body, { status, headers: { "content-type": type } });
const link = (id: string) => `https://docs.google.com/spreadsheets/d/${id}/edit#gid=0`;
const fakeFetch = (...answers: Response[]) => {
  const urls: string[] = [];
  const http = (async (target: string | URL | Request) => {
    urls.push(String(target));
    return answers.shift() ?? csv("", 500);
  }) as typeof fetch;
  return { http, urls };
};

test("sheetCsvUrl builds the export address and refuses other links", () => {
  assert.equal(sheetCsvUrl("https://docs.google.com/spreadsheets/d/abc123/edit#gid=42"), "https://docs.google.com/spreadsheets/d/abc123/export?format=csv&gid=42");
  assert.equal(sheetCsvUrl("https://docs.google.com/spreadsheets/d/abc123/edit?gid=7"), "https://docs.google.com/spreadsheets/d/abc123/export?format=csv&gid=7");
  assert.equal(sheetCsvUrl("https://docs.google.com/spreadsheets/d/abc123/edit"), "https://docs.google.com/spreadsheets/d/abc123/export?format=csv&gid=0");
  const published = "https://docs.google.com/spreadsheets/d/e/2PACX-xyz/pub?output=csv";
  assert.equal(sheetCsvUrl(published), published);
  assert.equal(sheetCsvUrl("https://example.com/x.csv"), null);
  assert.equal(sheetCsvUrl("https://docs.google.com.evil.com/spreadsheets/d/abc/edit"), null);
});

test("readSheet follows a redirect to Google's content host and parses the CSV", async () => {
  const redirect = new Response(null, { status: 307, headers: { location: "https://doc-0s-xx.googleusercontent.com/export/abc" } });
  const { http, urls } = fakeFetch(redirect, csv("Name,Phone\r\nAsha,9876543210\r\n"));
  assert.deepEqual(await readSheet(link("redirect1"), http), [["Name", "Phone"], ["Asha", "9876543210"]]);
  assert.equal(urls[1], "https://doc-0s-xx.googleusercontent.com/export/abc");
});

test("readSheet explains a private sheet and a wrong link", async () => {
  await assert.rejects(readSheet(link("private1"), fakeFetch(csv("<html>", 200, "text/html; charset=utf-8")).http), (e: Error) => e instanceof SheetError && e.message === 'Share the sheet as "Anyone with the link can view"');
  await assert.rejects(readSheet(link("missing1"), fakeFetch(csv("", 404)).http), (e: Error) => e instanceof SheetError && e.message === "Sheet not found: check the link");
});

test("readSheet gives up after 3 redirects", async () => {
  const hop = () => new Response(null, { status: 302, headers: { location: "https://doc-0s-xx.googleusercontent.com/x" } });
  await assert.rejects(readSheet(link("loop1"), fakeFetch(hop(), hop(), hop(), hop()).http), (e: Error) => e instanceof SheetError && e.message === "Google Sheets redirected too many times");
});

test("a redirect to Google's sign-in page means the sheet is private; a broken redirect is a SheetError", async () => {
  const signIn = new Response(null, { status: 302, headers: { location: "https://accounts.google.com/ServiceLogin?x=1" } });
  await assert.rejects(readSheet(link("signin1"), fakeFetch(signIn).http), (e: Error) => e instanceof SheetError && e.message === 'Share the sheet as "Anyone with the link can view"');
  const broken = new Response(null, { status: 302, headers: { location: "http://[bad" } });
  await assert.rejects(readSheet(link("broken1"), fakeFetch(broken).http), (e: Error) => e instanceof SheetError && e.message === "Google answered with a broken redirect");
});

test("a second read of the same link within a minute makes no request", async () => {
  const first = fakeFetch(csv("a,b\n1,2\n"));
  const rows = await readSheet(link("cached1"), first.http);
  const second = fakeFetch();
  assert.deepEqual(await readSheet(link("cached1"), second.http), rows);
  assert.equal(second.urls.length, 0);
});

test("the route refuses a non-Google link, and another organization's workspace", async () => {
  const workspaceOf = async (org: string) => (await app.inject({ method: "GET", url: "/workspaces", headers: adminOf(org) })).json<Workspace[]>()[0]!.id;
  const ws = await workspaceOf(orgA);
  await workspaceOf(orgB);
  const read = (headers: Record<string, string>, url: string) => app.inject({ method: "POST", url: `/workspaces/${ws}/sheets/read`, headers, payload: { url } });
  const bad = await read(memberOf(orgA), "https://example.com/x.csv");
  assert.equal(bad.statusCode, 400);
  assert.equal((await read(adminOf(orgB), "https://example.com/x.csv")).statusCode, 404);
});

test("lookupRow matches the column case-insensitively, phones by their last 10 digits, text trimmed and lower-cased", () => {
  const rows = [
    ["Name", "Phone", "Email"],
    ["Asha", "+91 98765 43210", "asha@x.com"],
    ["Ravi", "12", "ravi@x.com"],
  ];
  assert.deepEqual(lookupRow(rows, "phone", "9876543210"), { Name: "Asha", Phone: "+91 98765 43210", Email: "asha@x.com" });
  assert.equal(lookupRow(rows, "phone", "ph: 98765 43210")?.Name, "Asha");
  assert.equal(lookupRow(rows, "phone", "98765 43210 (mobile)")?.Name, "Asha");
  assert.equal(lookupRow([["Id"], ["ORD-1234567"]], "id", "INV-1234567"), null);
  assert.equal(lookupRow(rows, " EMAIL ", " ASHA@x.com ")?.Name, "Asha");
  assert.equal(lookupRow(rows, "Phone", "12")?.Name, "Ravi");
  assert.equal(lookupRow(rows, "Phone", "9999999999"), null);
  assert.equal(lookupRow(rows, "Nope", "x"), null);
});

test("lookupRow digit matching only applies to phone-like values, so ids and emails never cross-match", () => {
  const rows = [["Ref", "Name"], ["INV-1234567", "Ana"], ["b1234567@x.com", "Bo"], ["ORD-1234567", "Cy"]];
  assert.equal(lookupRow(rows, "Ref", "ORD-1234567")?.Name, "Cy");
  assert.equal(lookupRow([["Ref", "Name"], ["INV-1234567", "Ana"]], "Ref", "ORD-1234567"), null);
  assert.equal(lookupRow([["Email", "Name"], ["b1234567@x.com", "Bo"]], "Email", "a1234567@x.com"), null);
  assert.equal(lookupRow(rows, "Ref", "b1234567@x.com")?.Name, "Bo");
});
