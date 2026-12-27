// Public verification key published by this Supabase project at
// /auth/v1/.well-known/jwks.json. Refresh this file if the signing key rotates.
export const SUPABASE_JWKS = {
  keys: [
    {
      alg: "ES256",
      crv: "P-256",
      ext: true,
      key_ops: ["verify"],
      kid: "0d43a371-ffa5-4ffe-946a-386cf7260960",
      kty: "EC",
      use: "sig",
      x: "9HjpynsCSY4tFIxWBO1JeC2AxMOCwJrzdcKeN63C_cg",
      y: "kie301xNKqieBcLKADlZaNMcMwBC4Dz-2nWofgzoDgU",
    },
  ],
};
