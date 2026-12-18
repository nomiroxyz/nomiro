declare module "snarkjs" {
  type Proof = { pi_a: string[]; pi_b: string[][]; pi_c: string[] };
  export const groth16: {
    fullProve(input: object, wasm: string | Uint8Array, zkey: string | Uint8Array): Promise<{ proof: Proof; publicSignals: string[] }>;
    verify(vkey: object, publicSignals: string[], proof: Proof): Promise<boolean>;
  };
}
