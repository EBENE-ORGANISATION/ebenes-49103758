// Aucune connexion : le client Supabase, Resend et le serveur Deno sont simulés.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const simulation = vi.hoisted(() => ({
  generateLink: vi.fn(), createUser: vi.fn(), listUsers: vi.fn(), fetch: vi.fn(),
  refus: '', journal: [] as string[],
}))
vi.mock('https://esm.sh/@supabase/supabase-js@2.57.4', () => ({
  createClient: () => ({
    auth: {
      getClaims: async () => ({ data: { claims: { sub: 'super' } }, error: null }),
      admin: { generateLink: simulation.generateLink, createUser: simulation.createUser, listUsers: simulation.listUsers },
    },
    from: (table: string) => ({
      select: () => ({ eq: async () => ({ data: [{ role: 'admin_general' }], error: null }) }),
      insert: () => ({ select: () => ({ single: async () => ({ data: { id: 'societe', slug: 'test' }, error: null }) }) }),
      update: () => ({ eq: async () => ({ error: null }) }),
      upsert: async () => {
        simulation.journal.push(table)
        return { error: simulation.refus === table ? { message: 'refus simulé' } : null }
      },
    }),
  }),
}))

let traiter: (requete: Request) => Promise<Response>
let env: Record<string, string>

async function appeler(action: string, payload: Record<string, unknown>, aal = 'aal2') {
  const reponse = await traiter(new Request('https://exemple.invalid', {
    method: 'POST',
    headers: { Authorization: `Bearer e30.${btoa(JSON.stringify({ aal }))}.x` },
    body: JSON.stringify({ action, payload }),
  }))
  return { statut: reponse.status, corps: await reponse.json() }
}
const creer = (payload = {}) =>
  appeler('create_societe', { nom: 'Test', slug: 'test', plan: 'starter', admin_email: 'Admin@exemple.invalid', ...payload })
const courriel = () => JSON.parse(simulation.fetch.mock.calls[0][1].body)
const lien = () => new DOMParser().parseFromString(courriel().html, 'text/html').querySelector('a')!.getAttribute('href')

async function charger() {
  vi.resetModules()
  await import('./index')
}

beforeEach(async () => {
  vi.clearAllMocks()
  simulation.refus = ''
  simulation.journal = []
  simulation.generateLink.mockResolvedValue({ data: { properties: { hashed_token: 'jeton+1' } }, error: null })
  simulation.createUser.mockResolvedValue({ data: { user: { id: 'nouveau' } }, error: null })
  simulation.listUsers.mockResolvedValue({ data: { users: [] }, error: null })
  simulation.fetch.mockImplementation(async () => { simulation.journal.push('e-mail'); return new Response('{}') })
  env = { SUPABASE_URL: 'https://exemple.invalid', SUPABASE_ANON_KEY: 'anon', SUPABASE_SERVICE_ROLE_KEY: 'service', RESEND_API_KEY: 'cle-de-test' }
  vi.stubGlobal('Deno', { env: { get: (cle: string) => env[cle] }, serve: (f: typeof traiter) => { traiter = f } })
  vi.stubGlobal('fetch', simulation.fetch)
  vi.spyOn(console, 'error').mockImplementation(() => {})
  await charger()
})
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe('reset_password', () => {
  it('envoie un lien qui ouvre ebnservicess.com', async () => {
    expect((await appeler('reset_password', { email: 'a@exemple.invalid' })).corps).toEqual({ ok: true })
    expect(simulation.generateLink).toHaveBeenCalledWith({ type: 'recovery', email: 'a@exemple.invalid' })
    expect(courriel().to).toEqual(['a@exemple.invalid'])
    expect(lien()).toBe('https://ebnservicess.com/?token_hash=jeton%2B1&type=recovery')
  })

  it('respecte PUBLIC_SITE_URL', async () => {
    env.PUBLIC_SITE_URL = 'https://autre.invalid/'
    await charger()
    await appeler('reset_password', { email: 'a@exemple.invalid' })
    expect(lien()).toBe('https://autre.invalid/?token_hash=jeton%2B1&type=recovery')
  })

  it.each([
    ['Resend refuse', () => simulation.fetch.mockResolvedValue(new Response('', { status: 422 }))],
    ['le réseau échoue', () => simulation.fetch.mockRejectedValue(new Error('réseau'))],
    ['le lien est refusé', () => simulation.generateLink.mockResolvedValue({ data: null, error: new Error('inconnu') })],
    ['le jeton manque', () => simulation.generateLink.mockResolvedValue({ data: { properties: {} }, error: null })],
  ])('rend une erreur lisible si %s', async (_cas, preparer) => {
    preparer()
    const { statut, corps } = await appeler('reset_password', { email: 'a@exemple.invalid' })
    expect(statut).toBe(200)
    expect(corps).toEqual({ error: expect.stringContaining("n'a pas pu être envoyé") })
  })

  it('ne crée pas de lien sans clé Resend', async () => {
    delete env.RESEND_API_KEY
    expect((await appeler('reset_password', { email: 'a@exemple.invalid' })).corps.error).toBeTruthy()
    expect(simulation.generateLink).not.toHaveBeenCalled()
  })

  it('refuse une session sans 2FA', async () => {
    expect((await appeler('reset_password', { email: 'a@exemple.invalid' }, 'aal1')).statut).toBe(403)
    expect(simulation.fetch).not.toHaveBeenCalled()
  })
})

describe('create_societe', () => {
  it("invite après le rattachement, avec un compte sans mot de passe", async () => {
    const { corps } = await creer()
    expect(corps.invited).toMatchObject({ method: 'invite', email: 'admin@exemple.invalid', email_envoye: true })
    expect(simulation.createUser.mock.calls[0][0].password).toBeUndefined()
    expect(simulation.journal).toEqual(['user_societes', 'user_roles', 'e-mail'])
    expect(lien()).toMatch(/^https:\/\/ebnservicess\.com\/\?token_hash=/)
  })

  it("signale une invitation non partie", async () => {
    simulation.fetch.mockResolvedValue(new Response('', { status: 500 }))
    const { statut, corps } = await creer()
    expect(statut).toBe(200)
    expect(corps.invited.email_envoye).toBe(false)
  })

  it.each(['user_societes', 'user_roles'])("n'envoie rien si %s refuse l'écriture", async (table) => {
    simulation.refus = table
    const { statut, corps } = await creer()
    expect(statut).toBe(207)
    expect(corps.warning).toContain('refus simulé')
    expect(corps.invited).toBeUndefined()
    expect(simulation.fetch).not.toHaveBeenCalled()
  })

  it('rattache un compte existant sans e-mail', async () => {
    simulation.listUsers.mockResolvedValue({ data: { users: [{ id: 'ancien', email: 'admin@exemple.invalid' }] }, error: null })
    expect((await creer()).corps.invited.already_existed).toBe(true)
    expect(simulation.createUser).not.toHaveBeenCalled()
    expect(simulation.fetch).not.toHaveBeenCalled()
  })

  it('garde le mode mot de passe sans e-mail', async () => {
    const { corps } = await creer({ admin_method: 'password', admin_password: 'motdepasse1' })
    expect(corps.invited).toMatchObject({ method: 'password', password: 'motdepasse1' })
    expect(simulation.createUser.mock.calls[0][0].password).toBe('motdepasse1')
    expect(simulation.fetch).not.toHaveBeenCalled()
  })
})
