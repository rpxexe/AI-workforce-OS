import type { ChannelSender } from "@workforce/channels";
import type { CrmRecord } from "@workforce/shared";

/** A bucket or container the organization owns. Keys are paths inside it; data is whole files (knowledge uploads, 10 MB). */
export interface ObjectStorage {
  readonly name: string;
  put(key: string, data: Buffer, contentType: string): Promise<void>;
  /** Fails with ProviderError("config") when the object does not exist. */
  get(key: string): Promise<Buffer>;
  /** Deleting a missing object succeeds. */
  delete(key: string): Promise<void>;
  /** A cheap authenticated call proving the credentials and the bucket: Test Connection. */
  check(): Promise<void>;
}

/** An email sender (ChannelSender with kind "email") that can also prove its credentials without sending. */
export type EmailSender = ChannelSender & { readonly name: string; check(): Promise<void> };

/** An organization's CRM: finds the person by email or phone, creates them when new, and files the rest as a note. */
export interface CrmClient {
  readonly name: string;
  upsertContact(record: CrmRecord): Promise<{ id: string; created: boolean }>;
  /** A cheap authenticated call proving the credentials: Test Connection. */
  check(): Promise<void>;
}
