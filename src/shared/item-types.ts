export type Source = 'bookmark' | 'history' | 'tab';

export type Item = {
  id: string;
  source: Source;
  url: string;
  canonicalUrl: string;
  domain: string;
  title: string;
  folderPath?: string[];
  tags?: string[];
  createdAt: number;
  lastVisitAt?: number;
  visitCount: number;
  vectorHash?: string;
  snippetHash?: string;
  byteSize?: number;
};

export type ItemInput = Omit<Item, 'canonicalUrl' | 'domain'>;

export type ItemQuery = {
  source?: Source;
  folderPath?: string;
  domain?: string;
  timeRange?: { from: number; to: number };
  prefix?: string;
  limit?: number;
};
