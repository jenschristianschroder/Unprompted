export const genres = ['Fiction', 'Poetry', 'Essays', 'Fragments', 'Letters']
export const covers = ['Summit', 'Tide', 'Orbit', 'Forest', 'Passage', 'Dunes']
export const invitationId = '00000000-0000-4000-8000-000000000004'
export const founderId = '00000000-0000-4000-8000-000000000000'
export const minutes = (body) => Math.max(1, Math.ceil(body.trim().split(/\s+/).length / 210))
