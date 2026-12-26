const KEY = 'hd.gym.user'

/** Who last used the gym page on this phone, so it can open before, or without, a login check. */
export const gymUser = () => { try { return localStorage.getItem(KEY) } catch { return null } }
export const rememberGymUser = (id: string) => { try { localStorage.setItem(KEY, id) } catch { /* ignore */ } }
export const forgetGymUser = () => { try { localStorage.removeItem(KEY) } catch { /* ignore */ } }
