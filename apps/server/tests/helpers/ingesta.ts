// Los datos con los que se arranca el hilo de ingesta en un test.
import type { FuenteActiva } from '../../src/dominios/licitaciones/fuentes.js';
import type { DatosIngesta } from '../../src/dominios/licitaciones/protocolo.js';

export const datosDeIngesta = (dataDir: string, fuentes: FuenteActiva[]): DatosIngesta => ({
  dataDir,
  fuentes,
  maxPaginas: 1,
  syncMinutos: 30,
  historicoTodo: false,
  comparar: [],
});
