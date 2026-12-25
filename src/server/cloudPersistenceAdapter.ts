/**
 * Pluggable Cloud Firestore REST persistence adapter for multi-instance Cloud Run deployments.
 * Falls back cleanly to atomic local JSON files when FIRESTORE_ACCESS_TOKEN / Cloud Run IAM is not active.
 */

export interface CloudPersistenceConfig {
  projectId: string | null;
  databaseId: string;
  accessToken: string | null;
}

export interface CloudPersistenceStatus {
  backend: 'firestore-rest' | 'local-json';
  projectId: string | null;
  databaseId: string;
  configured: boolean;
}

const SAFE_SEGMENT_RE = /^[A-Za-z0-9._()-]{1,128}$/;

function isSafeSegment(value: string): boolean {
  return SAFE_SEGMENT_RE.test(value) && !value.includes('..') && !value.includes('/');
}

/**
 * Serializes plain JSON-compatible JS values into Cloud Firestore REST API Value objects.
 */
export function toFirestoreValue(val: unknown): Record<string, unknown> {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) return { nullValue: null };
    return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  }
  if (typeof val === 'string') return { stringValue: val };
  if (Array.isArray(val)) {
    return {
      arrayValue: {
        values: val.map((item) => toFirestoreValue(item)),
      },
    };
  }
  if (typeof val === 'object') {
    const fields: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (v !== undefined) {
        fields[k] = toFirestoreValue(v);
      }
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

/**
 * Deserializes a Cloud Firestore REST API Value object back into plain JS types.
 */
export function fromFirestoreValue(val: unknown): unknown {
  if (!val || typeof val !== 'object') return null;
  const obj = val as Record<string, unknown>;
  if ('nullValue' in obj) return null;
  if ('booleanValue' in obj) return Boolean(obj.booleanValue);
  if ('integerValue' in obj) return Number(obj.integerValue);
  if ('doubleValue' in obj) return Number(obj.doubleValue);
  if ('stringValue' in obj) return String(obj.stringValue);
  if ('timestampValue' in obj) return String(obj.timestampValue);
  if ('arrayValue' in obj) {
    const arr = (obj.arrayValue as { values?: unknown[] } | undefined)?.values;
    return Array.isArray(arr) ? arr.map((item) => fromFirestoreValue(item)) : [];
  }
  if ('mapValue' in obj) {
    const fields = (obj.mapValue as { fields?: Record<string, unknown> } | undefined)?.fields;
    const out: Record<string, unknown> = {};
    if (fields && typeof fields === 'object') {
      for (const [k, v] of Object.entries(fields)) {
        out[k] = fromFirestoreValue(v);
      }
    }
    return out;
  }
  return null;
}

export function toFirestoreDocument(record: Record<string, unknown>): {
  fields: Record<string, unknown>;
} {
  const fields: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(record)) {
    if (v !== undefined) {
      fields[k] = toFirestoreValue(v);
    }
  }
  return { fields };
}

export function fromFirestoreDocument(doc: unknown): Record<string, unknown> | null {
  if (!doc || typeof doc !== 'object') return null;
  const fields = (doc as { fields?: Record<string, unknown> }).fields;
  if (!fields || typeof fields !== 'object') return null;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(fields)) {
    out[k] = fromFirestoreValue(v);
  }
  return out;
}

export class CloudPersistenceAdapter {
  private readonly projectId: string | null;
  private readonly databaseId: string;
  private readonly accessToken: string | null;
  private readonly fetchImpl: typeof fetch;

  constructor(
    config: Partial<CloudPersistenceConfig> = {},
    fetchImpl: typeof fetch = globalThis.fetch
  ) {
    const rawProject = (config.projectId ?? process.env.FIRESTORE_PROJECT_ID ?? '').trim();
    const rawDb = (config.databaseId ?? process.env.FIRESTORE_DATABASE_ID ?? '(default)').trim();
    const rawToken = (config.accessToken ?? process.env.FIRESTORE_ACCESS_TOKEN ?? '').trim();

    this.projectId = rawProject && isSafeSegment(rawProject) ? rawProject : null;
    this.databaseId = rawDb && isSafeSegment(rawDb) ? rawDb : '(default)';
    this.accessToken = rawToken || null;
    this.fetchImpl = fetchImpl;
  }

  public getStatus(): CloudPersistenceStatus {
    const configured = Boolean(this.projectId && this.accessToken);
    return {
      backend: configured ? 'firestore-rest' : 'local-json',
      projectId: this.projectId,
      databaseId: this.databaseId,
      configured,
    };
  }

  public buildDocumentUrl(collection: string, docId: string): string | null {
    if (!this.projectId || !isSafeSegment(collection) || !isSafeSegment(docId)) {
      return null;
    }
    return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      this.projectId
    )}/databases/${encodeURIComponent(this.databaseId)}/documents/${encodeURIComponent(
      collection
    )}/${encodeURIComponent(docId)}`;
  }

  public async upsertDocument(
    collection: string,
    docId: string,
    record: Record<string, unknown>
  ): Promise<boolean> {
    if (!this.accessToken) return false;
    const url = this.buildDocumentUrl(collection, docId);
    if (!url) return false;
    try {
      const res = await this.fetchImpl(url, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.accessToken}`,
        },
        body: JSON.stringify(toFirestoreDocument(record)),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  public async getDocument(
    collection: string,
    docId: string
  ): Promise<Record<string, unknown> | null> {
    if (!this.accessToken) return null;
    const url = this.buildDocumentUrl(collection, docId);
    if (!url) return null;
    try {
      const res = await this.fetchImpl(url, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${this.accessToken}`,
        },
      });
      if (!res.ok) return null;
      const body = (await res.json()) as unknown;
      return fromFirestoreDocument(body);
    } catch {
      return null;
    }
  }

  public async deleteDocument(collection: string, docId: string): Promise<boolean> {
    if (!this.accessToken) return false;
    const url = this.buildDocumentUrl(collection, docId);
    if (!url) return false;
    try {
      const res = await this.fetchImpl(url, {
        method: 'DELETE',
        headers: {
          Authorization: `Bearer ${this.accessToken}`,
        },
      });
      return res.ok;
    } catch {
      return false;
    }
  }
}
