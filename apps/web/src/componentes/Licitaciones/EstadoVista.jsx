// El estado del radar de licitaciones repartido por las pestañas de Ajustes: Fuentes y filtros
// (ingesta por fuente, histórico de años, pliegos ilegibles y cuentas), Drive (carpetas en
// Conocimiento y su reorganización) y Hermes (perfiles, programado, trabajos y fichas).
import { useState } from 'react';
import { FolderSync, History } from 'lucide-react';
import { TINTA, TINTA_2, RIESGO, BORDE, IMPIDE } from '../../lib/tema';
import { licitacionesApi } from '../../lib/licitacionesApi';
import {
  avancePieza,
  duracion,
  etiquetaEstado,
  etiquetaModelo,
  etiquetaReorganizacion,
  resumenRecuperacionIntervalo,
  textoIngesta,
  textoIntento,
  tonoReorganizacion,
} from '../../lib/licitacionesFormato';
import { fechaHora } from '../../lib/formato';
import { textoRecuperacion } from '../../lib/alertas';
import { FUENTES_PLACSP, fuentesDelEstado, NOMBRE_FUENTE, textoHuecos, textoMotivo } from '../../lib/fuentesFormato';
import { ESTADOS_HISTORICO, progresoHistorico } from '../../lib/preciosFormato';
import { KPI, SectionCard } from '../Biblioteca/bibliotecaUi';
import { Aviso, Boton, Chip } from '../ui';
import ProgramadoBloque from '../comun/ProgramadoBloque';
import TrabajosEstado from '../comun/TrabajosEstado';
import useUsuario from '../../hooks/useUsuario';
import { esAdmin } from '../../lib/usuarioActual';

const TONO_HISTORICO = {
  pendiente: 'neutro',
  descargando: 'neutro',
  procesando: 'neutro',
  hecho: 'ok',
  error: 'impide',
};

// Lo que «Programado» deja lanzar a mano (lo mismo que los botones de la cabecera).
const ACCIONES = {
  sync: { texto: 'Sincronizar ahora', fn: licitacionesApi.sincronizar },
  cribar: { texto: 'Cribar ahora', fn: licitacionesApi.cribar },
  pausar_regeneracion: { texto: 'Pausar', fn: () => licitacionesApi.regeneracionFichas('pausar') },
  reanudar_regeneracion: { texto: 'Reanudar', fn: () => licitacionesApi.regeneracionFichas('reanudar') },
};

function Conteos({ titulo, datos, etiqueta = (k) => k }) {
  const filas = Object.entries(datos ?? {});
  return (
    <SectionCard title={titulo}>
      {filas.length === 0 ? (
        <div style={{ fontSize: 12.5, color: TINTA_2 }}>Aún no hay datos.</div>
      ) : (
        filas.map(([k, n]) => (
          <div
            key={k}
            style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5, color: TINTA, padding: '2px 0' }}
          >
            <span>{etiqueta(k)}</span>
            <span className="tabular-nums">{n}</span>
          </div>
        ))
      )}
    </SectionCard>
  );
}

const celda = { padding: '4px 8px', textAlign: 'left', whiteSpace: 'nowrap' };
const valor = (v, sufijo = '') => (v == null ? '—' : `${v}${sufijo}`);

// Calidad de las fichas (medida por código) y lo que costaron, por modelo: para elegir el
// modelo del perfil de Hermes con las mismas fichas.
function FichasHermes({ f }) {
  if (!f?.recientes?.length) return null;
  return (
    <SectionCard title="FICHAS DE HERMES">
      {f.por_modelo.length > 0 && (
        <div style={{ fontSize: 12.5, color: TINTA, marginBottom: 8 }}>
          {f.por_modelo.map((m) => (
            <div key={m.modelo}>
              <b style={{ fontWeight: 600 }}>{etiquetaModelo(m.modelo)}</b>: {m.fichas} fichas · calidad media{' '}
              {valor(m.calidad_media, '/100')} · {valor(m.dudosos_media, ' %')} por confirmar ·{' '}
              {m.duracion_media_s == null ? '—' : duracion(m.duracion_media_s)} · {valor(m.tokens_media)} tokens
            </div>
          ))}
          <div style={{ fontSize: 11.5, color: TINTA_2 }}>
            Medias de las fichas hechas con la versión actual del análisis (v{f.version_actual}).
          </div>
        </div>
      )}
      <div style={{ overflowX: 'auto' }}>
        <table style={{ width: '100%', fontSize: 12, color: TINTA, borderCollapse: 'collapse' }}>
          <thead>
            <tr style={{ color: TINTA_2 }}>
              {[
                'Licitación',
                'Versión',
                'Modelo',
                'Calidad',
                'Por confirmar',
                'Corregidos',
                'Duración',
                'Llamadas',
                'Recortadas',
              ].map((t) => (
                <th key={t} scope="col" style={celda}>
                  {t}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {f.recientes.map((r) => (
              <tr key={`${r.licitacion}-${r.creada_en}`} style={{ borderTop: `1px solid ${BORDE}` }}>
                <td style={celda}>{r.licitacion}</td>
                <td style={celda}>v{r.version}</td>
                <td style={celda}>{r.modelo ? etiquetaModelo(r.modelo) : '—'}</td>
                <td style={celda}>{valor(r.calidad)}</td>
                <td style={celda}>{valor(r.dudosos_pct, ' %')}</td>
                <td style={celda}>{valor(r.corregidos)}</td>
                <td style={celda}>{r.duracion_s == null ? '—' : duracion(r.duracion_s)}</td>
                <td style={celda}>{valor(r.llamadas)}</td>
                <td style={{ ...celda, color: r.recortadas ? RIESGO : TINTA }}>{r.recortadas}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </SectionCard>
  );
}

// Pliegos bajados que la Biblioteca no puede leer: sin ellos no hay ficha (no se pide sola).
function PliegosIlegibles({ filas = [] }) {
  if (!filas.length) return null;
  return (
    <SectionCard title="PLIEGOS QUE NO SE PUEDEN LEER">
      <div style={{ fontSize: 12.5, color: TINTA_2, marginBottom: 6 }}>
        La ficha automática no se pide mientras el PCAP (o el PPT) no se pueda leer. Revisa el documento en Drive: si es
        un escaneo, súbelo en PDF con texto.
      </div>
      {filas.map((p) => (
        <div key={p.ruta} style={{ fontSize: 12.5, color: TINTA, padding: '3px 0', borderTop: `1px solid ${BORDE}` }}>
          <div>
            {p.titulo} <span style={{ color: TINTA_2 }}>· {p.clase.toUpperCase()}</span>
          </div>
          <div style={{ color: RIESGO }}>
            {p.ruta.split('/').pop()}: {p.problema}
          </div>
        </div>
      ))}
    </SectionCard>
  );
}

function Fuente({ id, f, activa, plan }) {
  const u = f.ultima;
  const r = f.recuperacion;
  return (
    <SectionCard title={NOMBRE_FUENTE[id] ?? id}>
      <div style={{ fontSize: 12.5, color: TINTA, lineHeight: 1.7 }}>
        <div>Última vuelta: {fechaHora(f.ultima_vuelta)}</div>
        {plan && (
          <div>
            {plan.en_curso ? 'Sincronizando' : `Próxima vuelta: ${fechaHora(plan.proxima_en)}`}
            {plan.manual_pendiente ? ' · solicitud manual pendiente' : ''}
            {plan.fallos ? ` · ${plan.fallos} fallos consecutivos` : ''}
          </div>
        )}
        {'ultima_consulta_exitosa' in f && <div>Última consulta correcta: {fechaHora(f.ultima_consulta_exitosa)}</div>}
        {'hasta_observado' in f && <div>Última novedad observada: {fechaHora(f.hasta_observado)}</div>}
        {f.hasta && f.cobertura_desde ? (
          <div>
            Cobertura confirmada del {fechaHora(f.cobertura_desde)} al {fechaHora(f.hasta)}
          </div>
        ) : f.hasta ? (
          <div>
            {'hasta_observado' in f ? 'Cobertura confirmada hasta' : 'Última marca'}: {fechaHora(f.hasta)}
          </div>
        ) : (
          <div style={{ color: RIESGO }}>Sin primera carga confirmada</div>
        )}
        {f.hasta_heredado && <div>Referencia anterior sin verificar: {fechaHora(f.hasta_heredado)}</div>}
        {r && (
          <div style={{ color: r.estado === 'bloqueada' ? IMPIDE : RIESGO, overflowWrap: 'anywhere' }}>
            <div>
              {textoRecuperacion(r)} {r.motivo}
            </div>
            <div>Último avance: {fechaHora(r.ultimo_avance)}</div>
            <div>
              {r.paginas} páginas · {r.rechazadas} entradas rechazadas · {r.intentos} intentos
            </div>
            {activa && r.estado === 'pendiente' && <div>Se reanuda en la próxima vuelta.</div>}
          </div>
        )}
        {f.pendientes_prefiltro != null && <div>Pendientes de prefiltro: {f.pendientes_prefiltro}</div>}
        {u && (
          <div style={{ color: TINTA_2 }}>
            {u.paginas} páginas · {u.entradas} entradas · {u.cambiadas} nuevas o cambiadas
            {u.errores ? ` · ${u.errores} ilegibles` : ''}
          </div>
        )}
        {f.ultimo_error && f.ultimo_error !== r?.motivo && (
          <div style={{ color: RIESGO }}>Último error: {f.ultimo_error}</div>
        )}
      </div>
    </SectionCard>
  );
}

function anio(texto) {
  const t = String(texto ?? '').trim();
  if (!t) return null;
  const n = Number(t);
  return Number.isInteger(n) && n >= 2012 && n <= 2100 ? n : NaN;
}

function PedirIntervalo({ onPedido }) {
  const [fuente, setFuente] = useState('perfiles');
  const [desde, setDesde] = useState('');
  const [hasta, setHasta] = useState('');
  const [repetir, setRepetir] = useState(false);
  const [aviso, setAviso] = useState(null);
  const [ocupado, setOcupado] = useState(false);
  const hoy = new Date().toISOString().slice(0, 10);
  const enviar = async (e) => {
    e.preventDefault();
    if (!desde || !hasta || desde > hasta || hasta > hoy) {
      setAviso({ tono: 'error', texto: 'Indica un intervalo de fechas válido y no futuro.' });
      return;
    }
    setOcupado(true);
    try {
      const r = await licitacionesApi.recuperarIntervalo({ fuente, desde, hasta, motivo: 'incidencia', repetir });
      setAviso({
        tono: 'info',
        texto: `${r.pedidos ? 'Intervalo en cola.' : 'El intervalo ya está registrado.'}${r.en_marcha ? '' : ' Se procesará al arrancar la ingesta.'}`,
      });
      onPedido();
    } catch (err) {
      setAviso({ tono: 'error', texto: err.message });
    } finally {
      setOcupado(false);
    }
  };
  const campo = { display: 'block', marginTop: 3 };
  return (
    <form onSubmit={enviar} style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
      <label style={{ fontSize: 12, color: TINTA_2 }}>
        Fuente
        <select className="input-field" value={fuente} onChange={(e) => setFuente(e.target.value)} style={campo}>
          {Object.entries(FUENTES_PLACSP).map(([id, nombre]) => (
            <option key={id} value={id}>
              {nombre}
            </option>
          ))}
        </select>
      </label>
      <label style={{ fontSize: 12, color: TINTA_2 }}>
        Desde (UTC)
        <input
          className="input-field"
          type="date"
          required
          max={hoy}
          value={desde}
          onChange={(e) => setDesde(e.target.value)}
          style={campo}
        />
      </label>
      <label style={{ fontSize: 12, color: TINTA_2 }}>
        Hasta (incluido, UTC)
        <input
          className="input-field"
          type="date"
          required
          min={desde || undefined}
          max={hoy}
          value={hasta}
          onChange={(e) => setHasta(e.target.value)}
          style={campo}
        />
      </label>
      <label style={{ fontSize: 12, color: TINTA_2, display: 'flex', gap: 6, alignItems: 'center', paddingBottom: 6 }}>
        <input type="checkbox" checked={repetir} onChange={(e) => setRepetir(e.target.checked)} />
        Repetir
      </label>
      <Boton Icono={History} submit escribe cargando={ocupado}>
        Recuperar intervalo
      </Boton>
      {aviso && (
        <div style={{ flexBasis: '100%' }}>
          <Aviso tono={aviso.tono}>{aviso.texto}</Aviso>
        </div>
      )}
    </form>
  );
}

/** Días en que una fuente de la PLACSP trajo muchas menos licitaciones de lo normal, y qué hace la aplicación con ellos. */
function HuecosIngesta({ filas }) {
  if (!filas?.length) return null;
  const huecos = filas.map((h) => ({ ...h, ...textoHuecos(h) }));
  return (
    <SectionCard title="DÍAS SOSPECHOSOS">
      <div style={{ fontSize: 12.5, color: TINTA_2, marginBottom: 8 }}>
        Laborables de los últimos 90 días sin licitaciones, o con muchas menos de lo normal para ese día de la semana.
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {huecos.map(({ fuente, hay, texto }) => (
          <Aviso
            key={fuente}
            tono={hay ? 'aviso' : 'info'}
            titulo={NOMBRE_FUENTE[fuente] ?? fuente}
            testid={`huecos-${fuente}`}
          >
            {texto}
          </Aviso>
        ))}
      </div>
      {huecos.some((h) => h.hay) && (
        <div style={{ fontSize: 12.5, color: TINTA_2, marginTop: 8 }}>
          La aplicación pide sola su recuperación, que se ve aquí debajo. Un día sigue señalado hasta que se lee el
          archivo de su mes entero, ya cerrado; si tampoco ahí hay nada, se da por revisado.
        </div>
      )}
    </SectionCard>
  );
}

function IntervalosRecuperacion({ filas, onPedido }) {
  const admin = esAdmin(useUsuario());
  if (!Array.isArray(filas)) return null;
  return (
    <SectionCard title="RECUPERACIÓN DE INTERVALOS">
      <div style={{ fontSize: 12.5, color: TINTA_2 }}>
        Recupera las versiones disponibles en los archivos oficiales, sin filtro sectorial. No certifica que se hayan
        conservado todas las publicaciones y bajas del intervalo.
      </div>
      {admin && <PedirIntervalo onPedido={onPedido} />}
      {!filas.length && <div style={{ fontSize: 12.5, color: TINTA_2 }}>No hay intervalos registrados.</div>}
      {filas.length === 100 && (
        <div style={{ fontSize: 12.5, color: TINTA_2 }}>
          Se muestran hasta 100 intervalos, con prioridad para los pendientes. Los anteriores se conservan.
        </div>
      )}
      {filas.map((r) => {
        const resumen = resumenRecuperacionIntervalo(r);
        return (
          <div key={r.id} style={{ borderTop: `1px solid ${BORDE}`, padding: '7px 0', fontSize: 12.5 }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
              <strong>{NOMBRE_FUENTE[r.fuente] ?? r.fuente}</strong>
              <span>
                {r.desde} — {r.hasta} · {textoMotivo(r.motivo)}
              </span>
              <Chip tono={resumen.tono} punto={false}>
                {resumen.texto}
              </Chip>
            </div>
            <div style={{ color: TINTA_2 }}>
              {resumen.guardadas} versiones válidas examinadas · {resumen.bajas} bajas examinadas · {resumen.errores}{' '}
              errores
            </div>
            {(r.piezas ?? []).map((p) => (
              <div key={p.mes} data-testid={`recuperacion-${r.id}-${p.mes}`} style={{ color: TINTA_2, marginTop: 3 }}>
                {p.mes}: {avancePieza(p)}
                {p.estado === 'descargando' ? ` · último avance: ${fechaHora(p.actualizado_en)}` : ''}
                {textoIntento(p) ? ` · ${textoIntento(p)}` : ''}
                {p.error ? ` · ${p.error}` : ''}
              </div>
            ))}
          </div>
        );
      })}
    </SectionCard>
  );
}

function PedirHistorico({ desdeInicial, onPedido }) {
  const [desde, setDesde] = useState(String(desdeInicial));
  const [hasta, setHasta] = useState('');
  const [repetir, setRepetir] = useState(false);
  const [aviso, setAviso] = useState(null);
  const enviar = async (e) => {
    e.preventDefault();
    const d = anio(desde);
    const h = anio(hasta);
    if (d === null || Number.isNaN(d) || Number.isNaN(h))
      return setAviso({ tono: 'error', texto: 'Los años van de 2012 en adelante.' });
    try {
      const r = await licitacionesApi.cargarHistorico({ desde: d, ...(h === null ? {} : { hasta: h }), repetir });
      const parada = r.en_marcha ? '' : ' La ingesta está parada: empezará cuando arranque.';
      setAviso({ tono: 'info', texto: `${r.pedidos} ${r.pedidos === 1 ? 'año' : 'años'} en cola.${parada}` });
      onPedido();
    } catch (err) {
      setAviso({ tono: 'error', texto: err.message });
    }
  };
  const campo = { display: 'block', width: 90, marginTop: 3 };
  return (
    <form
      onSubmit={enviar}
      style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end', margin: '10px 0' }}
    >
      <label style={{ fontSize: 12, color: TINTA_2 }}>
        Desde
        <input
          className="input-field"
          inputMode="numeric"
          value={desde}
          onChange={(e) => setDesde(e.target.value)}
          style={campo}
        />
      </label>
      <label style={{ fontSize: 12, color: TINTA_2 }}>
        Hasta
        <input
          className="input-field"
          inputMode="numeric"
          value={hasta}
          onChange={(e) => setHasta(e.target.value)}
          placeholder="este año"
          style={campo}
        />
      </label>
      <label style={{ fontSize: 12, color: TINTA_2, display: 'flex', alignItems: 'center', gap: 6, paddingBottom: 6 }}>
        <input type="checkbox" checked={repetir} onChange={(e) => setRepetir(e.target.checked)} /> Volver a cargar los
        años hechos
      </label>
      <Boton Icono={History} submit>
        Cargar histórico
      </Boton>
      {aviso && (
        <div style={{ flexBasis: '100%' }}>
          <Aviso tono={aviso.tono}>{aviso.texto}</Aviso>
        </div>
      )}
    </form>
  );
}

function Historico({ h, onPedido }) {
  if (!h) return null;
  return (
    <SectionCard
      title="HISTÓRICO DE ADJUDICACIONES"
      right={h.guarda_todo ? 'guarda todo' : 'solo el sector'}
      style={{ flexBasis: '100%' }}
    >
      <div style={{ fontSize: 12.5, color: TINTA_2, lineHeight: 1.5 }}>
        Baja los ZIP de la PLACSP (uno por mes desde 2018, anuales antes) para los precios y, más adelante, los
        competidores. Guarda solo lo del sector: CPV de <strong>Filtros</strong> y de <strong>Empresa</strong>, o
        palabras clave. La PLACSP es lenta (un mes de perfiles pesa más de 100 MB): un año tarda horas, sin frenar el
        radar. Si se corta, sigue donde iba.
      </div>
      <PedirHistorico desdeInicial={h.desde_por_defecto} onPedido={onPedido} />
      {h.anios.length > 0 && (
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', fontSize: 12, color: TINTA, borderCollapse: 'collapse' }}>
            <thead>
              <tr style={{ color: TINTA_2, textAlign: 'left' }}>
                <th scope="col">Año</th>
                <th scope="col">Fuente</th>
                <th scope="col">Estado</th>
                <th scope="col">Progreso</th>
              </tr>
            </thead>
            <tbody>
              {h.anios.map((f) => (
                <tr key={`${f.fuente}-${f.anio}`} style={{ borderTop: `1px solid ${BORDE}` }}>
                  <td className="tabular-nums" style={{ padding: '4px 6px 4px 0' }}>
                    {f.anio}
                  </td>
                  <td style={{ padding: '4px 6px' }}>{NOMBRE_FUENTE[f.fuente] ?? f.fuente}</td>
                  <td style={{ padding: '4px 6px' }}>
                    <Chip tono={TONO_HISTORICO[f.estado]} punto={false}>
                      {ESTADOS_HISTORICO[f.estado] ?? f.estado}
                    </Chip>
                  </td>
                  <td
                    className="tabular-nums"
                    style={{ padding: '4px 6px', color: f.estado === 'error' ? RIESGO : TINTA }}
                  >
                    {progresoHistorico(f)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </SectionCard>
  );
}

const TONO_CHIP = { exito: 'ok', error: 'impide', aviso: 'riesgo', info: 'neutro' };

function ListaRutas({ titulo, filas, color = TINTA }) {
  if (!filas?.length) return null;
  return (
    <details style={{ fontSize: 12, marginTop: 6 }}>
      <summary style={{ cursor: 'pointer', color: TINTA_2 }}>
        {titulo} ({filas.length})
      </summary>
      <ul style={{ margin: '4px 0 0', paddingLeft: 18, color, lineHeight: 1.6, overflowWrap: 'anywhere' }}>
        {filas.map((f) => (
          <li key={`${f.de ?? f.ruta}`}>
            {f.de ? (
              <>
                {f.de} → {f.a}
              </>
            ) : (
              <>
                {f.ruta}: <span style={{ color: TINTA_2 }}>{f.motivo}</span>
              </>
            )}
          </li>
        ))}
      </ul>
    </details>
  );
}

function Carpetas({ c, onRecargar }) {
  const [aviso, setAviso] = useState(null);
  if (!c) return null;
  const r = c.reorganizacion;
  // «Comprobando…» solo mientras de verdad mueve: al acabar manda el chip del estado.
  const visible = aviso && (aviso.tono !== 'info' || r.estado === 'en_curso') ? aviso : null;
  const comprobar = async () => {
    try {
      await licitacionesApi.reorganizarCarpetas();
      setAviso({ tono: 'info', texto: 'Comprobando en Drive…' });
    } catch (e) {
      setAviso({ tono: 'error', texto: e.message });
    }
    onRecargar();
  };
  const omitidas =
    r.total_omitidas > r.omitidas.length
      ? `Sin mover (primeras ${r.omitidas.length} de ${r.total_omitidas})`
      : 'Sin mover';
  return (
    <SectionCard
      title="CARPETAS EN CONOCIMIENTO"
      right={
        <Chip tono={TONO_CHIP[tonoReorganizacion(r.estado)]} punto={false}>
          {etiquetaReorganizacion(r.estado)}
        </Chip>
      }
      style={{ flexBasis: '100%' }}
    >
      <div style={{ fontSize: 12.5, color: TINTA, lineHeight: 1.7 }}>
        <div>
          Lo que baja el radar: <strong>Conocimiento/{c.radar}/&lt;año&gt;/</strong>
        </div>
        <div>
          Lo presentado: <strong>Conocimiento/{c.presentadas}/</strong>
        </div>
        {r.mensaje && (
          <div style={{ color: TINTA_2 }}>
            {r.mensaje}
            {r.actualizada_en ? ` (${fechaHora(r.actualizada_en)})` : ''}
          </div>
        )}
        {r.descarga_en_espera && (
          <div style={{ color: RIESGO }}>La descarga de pliegos espera a que termine la reorganización.</div>
        )}
      </div>
      <ListaRutas titulo="Movidas" filas={r.movidas} />
      <ListaRutas titulo={omitidas} filas={r.omitidas} color={TINTA_2} />
      <ListaRutas titulo="Con error" filas={r.errores} color={IMPIDE} />
      <div style={{ marginTop: 10 }}>
        <Boton
          Icono={FolderSync}
          onClick={comprobar}
          title="Vuelve a mirar en Drive y mueve lo que aún esté en la estructura anterior"
        >
          Comprobar de nuevo
        </Boton>
      </div>
      {visible && (
        <div style={{ marginTop: 8 }}>
          <Aviso tono={visible.tono}>{visible.texto}</Aviso>
        </div>
      )}
    </SectionCard>
  );
}

// De qué perfil de Hermes salen la preparación de ofertas y la crítica de la memoria: un
// crítico sin perfil propio es el mismo modelo que redacta y tiende a sobrevalorar.
function PerfilesOferta({ estado }) {
  if (!estado.hermes_oferta && !estado.hermes_critico) return null;
  const sinCritico = typeof estado.hermes_critico === 'string' && !estado.hermes_critico.startsWith('perfil propio');
  return (
    <div style={{ fontSize: 12.5, lineHeight: 1.6, color: TINTA_2 }}>
      {estado.hermes_oferta && <div>Preparación de ofertas: {estado.hermes_oferta}.</div>}
      {estado.hermes_critico && (
        <div style={{ color: sinCritico ? RIESGO : TINTA_2 }}>Crítico de la memoria: {estado.hermes_critico}.</div>
      )}
    </div>
  );
}

const cargando = <div style={{ color: TINTA_2, fontSize: 13 }}>Cargando…</div>;

/** Ajustes › Fuentes y filtros: la ingesta por fuente, el histórico, lo que no se puede leer y las cuentas. */
export function EstadoFuentes({ estado, onRecargar = () => {} }) {
  if (!estado) return cargando;
  const ing = estado.ingesta?.estado;
  const ingesta = textoIngesta(estado);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
        <KPI label="Licitaciones" value={ing?.contadores.total ?? '—'} hint="guardadas" />
        <KPI label="Abiertas" value={ing?.contadores.abiertas ?? '—'} hint="en plazo o anuncio previo" />
        <KPI label="Adjudicaciones" value={ing?.contadores.adjudicaciones ?? '—'} hint="para precios y competidores" />
        <div data-testid="estado-ingesta" style={{ display: 'contents' }}>
          <KPI
            label="Ingesta"
            value={ingesta.valor}
            hint={ingesta.pista}
            accent={estado.alertas_operacion?.some((a) => a.motivo.startsWith('ingesta_')) ? RIESGO : undefined}
          />
        </div>
      </div>
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
        {Object.entries(fuentesDelEstado(estado)).map(([id, f]) => (
          <Fuente key={id} id={id} f={f} activa={estado.ingesta.activa} plan={ing?.planificacion?.[id]} />
        ))}
      </div>
      <HuecosIngesta filas={estado.huecos_ingesta} />
      <IntervalosRecuperacion filas={estado.recuperaciones_intervalos} onPedido={onRecargar} />
      <Historico h={estado.historico} onPedido={onRecargar} />
      <PliegosIlegibles filas={estado.pliegos_ilegibles} />
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
        <Conteos titulo="OPORTUNIDADES" datos={estado.oportunidades} etiqueta={etiquetaEstado} />
        <Conteos titulo="LOTES DE CRIBA" datos={estado.lotes} />
        <Conteos titulo="PLIEGOS" datos={estado.pliegos} />
        <Conteos titulo="FICHAS" datos={estado.fichas} />
        <Conteos titulo="CARPETAS DE PRESENTADAS" datos={estado.carpetas?.carpetas_presentadas} />
      </div>
    </div>
  );
}

/** Ajustes › Drive: dónde deja el radar los pliegos en Conocimiento y la reorganización de carpetas. */
export function CarpetasConocimiento({ estado, onRecargar = () => {} }) {
  if (!estado) return cargando;
  return <Carpetas c={estado.carpetas} onRecargar={onRecargar} />;
}

/** Ajustes › Hermes: los perfiles de la oferta, lo programado, los trabajos de la cola y las fichas. */
export function EstadoHermes({ estado }) {
  if (!estado) return cargando;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <PerfilesOferta estado={estado} />
      <ProgramadoBloque dominios={['licitaciones']} acciones={ACCIONES} />
      <TrabajosEstado />
      <FichasHermes f={estado.fichas_hermes} />
    </div>
  );
}
