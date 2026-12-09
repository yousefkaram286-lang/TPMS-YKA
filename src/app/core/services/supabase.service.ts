import { Injectable } from '@angular/core';
import { SupabaseClient } from '@supabase/supabase-js';
import {
  createSupabaseClient,
  resolveSupabaseConfiguration,
  SupabaseConfiguration,
  SUPABASE_PROJECT_URL
} from '../config/app-config';

const FUNCTIONS_BASE_URL = `${SUPABASE_PROJECT_URL}/functions/v1`;

@Injectable({
  providedIn: 'root'
})
export class SupabaseService {
  private cached: SupabaseClient | null = null;

  /**
   * The shared client, built on first use from a configured publishable key.
   * When no key is configured this throws SupabaseConfigurationError naming what
   * is missing, instead of building a client around a placeholder key and failing
   * later with an opaque authentication error.
   */
  public get client(): SupabaseClient {
    if (!this.cached) this.cached = createSupabaseClient();
    return this.cached;
  }

  /** Whether this build can authenticate, and why not when it cannot. */
  public get configuration(): SupabaseConfiguration {
    return resolveSupabaseConfiguration();
  }

  public functionUrl(name: string): string {
    return `${FUNCTIONS_BASE_URL}/${name}`;
  }
}
