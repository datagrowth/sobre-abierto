// El contacto con el órgano de una desierta: su teléfono y su correo, cómo va, y si ya se le ha escrito por otra. Lo apunta
// quien escribe al órgano: la aplicación no envía nada.
import { useState } from 'react';
import useUsuario from '../../hooks/useUsuario';
import { fechaCorta, fechaHora, urlEnlazable } from '../../lib/formato';
import {
  contratoDesierta,
  enlaceCorreo,
  enlaceTelefono,
  ESTADOS_CONTACTO,
  etiquetaContacto,
  textoYaContactado,
} from '../../lib/oportunidadesFormato';
import { puede } from '../../lib/usuarioActual';
import { AreaTexto, Aviso, Boton, Campo, Chip, Dialogo, Selector } from '../ui';

// El mismo tope que en el servidor (desiertas/contacto.ts).
const MAX_NOTA = 280;
const OPCIONES = ESTADOS_CONTACTO.map((e) => ({ valor: e.key, texto: e.label }));

// Las acciones de la fila no abren la ficha.
const parar = (e) => e.stopPropagation();
const ENLACE = 'text-tinta underline';
const conQuien = (quien, cuando) => [quien, cuando].filter(Boolean).join(', ');

// Cómo preguntar al órgano si volverá a publicarla: su teléfono y su correo (mailto sin asunto) o, si el feed no los
// trae, la ficha en la plataforma que publica, donde puede estar. Los enlaces no abren la ficha de la fila.
export function ContactoOrgano({ d }) {
  const tel = enlaceTelefono(d.contacto?.telefono);
  const correo = enlaceCorreo(d.contacto?.email);
  if (!tel && !correo) {
    const url = urlEnlazable(d.url);
    return (
      url && (
        <a href={url} target="_blank" rel="noopener noreferrer" onClick={parar} className={`text-leyenda ${ENLACE}`}>
          Ver contacto en la plataforma
        </a>
      )
    );
  }
  return (
    <span data-testid="contacto-desierta" className="text-leyenda text-tinta-2 [overflow-wrap:anywhere]">
      {tel && (
        <a href={tel} onClick={parar} aria-label={`Llamar a ${d.organo}: ${d.contacto.telefono}`} className={ENLACE}>
          {d.contacto.telefono}
        </a>
      )}
      {tel && correo && ' · '}
      {correo && (
        <a href={correo} onClick={parar} aria-label={`Escribir a ${d.organo}: ${d.contacto.email}`} className={ENLACE}>
          {d.contacto.email}
        </a>
      )}
    </span>
  );
}

/** En la fila, para que nadie escriba dos veces al mismo órgano. */
export function YaContactado({ d, clave }) {
  if (!d.ya_contactado) return null;
  return (
    <span className="mt-1">
      <Chip tono="riesgo" testid={`ya-contactado-${clave}`} title={textoYaContactado(d.ya_contactado, d.organo)}>
        Ya contactado por otra desierta
      </Chip>
    </span>
  );
}

/** Cómo va, con quién lo apuntó y cuándo. Al pulsarlo se abre el diálogo. */
export function EstadoContacto({ d, clave, onVer }) {
  const { estado, quien, cuando } = d.seguimiento;
  const etiqueta = etiquetaContacto(estado);
  return (
    <span className="grid justify-items-start" data-testid={`contacto-estado-${clave}`}>
      <Boton
        variante="texto"
        tamano="pequeno"
        etiqueta={`${etiqueta}: contacto con el órgano de ${contratoDesierta(d)}`}
        onClick={() => onVer(d)}
      >
        {etiqueta}
      </Boton>
      {cuando && <small className="px-2.5 text-leyenda text-tinta-2">{conQuien(quien, fechaCorta(cuando))}</small>}
    </span>
  );
}

function Apuntado({ seguimiento: s }) {
  return (
    <>
      <b>{etiquetaContacto(s.estado)}</b>
      {s.cuando && ` (${conQuien(s.quien, fechaHora(s.cuando))})`}
      {s.nota && `. Nota: «${s.nota}»`}
    </>
  );
}

/**
 * d: la fila como está ahora en la lista, que se recarga sola; onGuardar(cambio): guarda y, si alguien lo ha cambiado antes,
 * trae lo suyo a `d` y lanza el error. Lo que la persona ha escrito no se toca aunque cambie la fila: se le enseña al lado.
 */
export function DialogoContacto({ d, onGuardar, onCerrar }) {
  const soloVer = !puede(useUsuario(), 'editor');
  const { seguimiento, ya_contactado: otra } = d;
  const [alAbrir] = useState(seguimiento);
  const [estado, setEstado] = useState(seguimiento.estado);
  const [nota, setNota] = useState(seguimiento.nota);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState(null);
  const cambiado = seguimiento.cuando !== alAbrir.cuando;
  // Mientras se guarda no se cierra: si falla, quien lo ha escrito tiene que saberlo.
  const cerrar = () => !guardando && onCerrar();
  const guardar = async () => {
    setGuardando(true);
    setError(null);
    try {
      await onGuardar({
        ...{ licitacion_id: d.licitacion_id, lote: d.lote, estado, nota: nota.trim() },
        visto: seguimiento.cuando,
      });
    } catch (e) {
      setError(e.message);
      setGuardando(false);
    }
  };
  return (
    <Dialogo
      abierto
      titulo="Contacto con el órgano"
      onCerrar={cerrar}
      ancho={520}
      testid="desierta-contacto"
      acciones={
        <>
          <Boton onClick={cerrar} disabled={guardando}>
            Cancelar
          </Boton>
          <Boton variante="principal" escribe cargando={guardando} onClick={guardar} testid="guardar-contacto">
            {cambiado ? 'Guardar lo mío' : 'Guardar'}
          </Boton>
        </>
      }
    >
      <div className="grid gap-3 max-h-[60vh] overflow-auto">
        <p className="m-0 grid gap-0.5 text-tabla text-tinta-2">
          <b className="text-tinta">{contratoDesierta(d)}</b>
          <span>{d.organo}</span>
          <ContactoOrgano d={d} />
        </p>
        {otra && (
          <Aviso tono="aviso">
            {textoYaContactado(otra, d.organo)} ({conQuien(otra.quien, fechaHora(otra.cuando))}).
          </Aviso>
        )}
        {cambiado && (
          <Aviso tono="error">
            {seguimiento.quien ?? 'Alguien'} lo ha cambiado mientras lo tenías abierto. Ahora consta:{' '}
            <Apuntado seguimiento={seguimiento} />
          </Aviso>
        )}
        {error && !cambiado && <Aviso tono="error">{error}</Aviso>}
        <div>
          <Campo etiqueta="Cómo va">
            <Selector
              opciones={OPCIONES}
              value={estado}
              onChange={(e) => setEstado(e.target.value)}
              disabled={soloVer}
            />
          </Campo>
          <Campo etiqueta="Nota" ayuda="La ve todo el equipo. No llega a Hermes ni al resumen por correo.">
            <AreaTexto
              value={nota}
              onChange={(e) => setNota(e.target.value)}
              rows={3}
              maxLength={MAX_NOTA}
              readOnly={soloVer}
            />
          </Campo>
          <p className="m-0 text-leyenda text-tinta-2">
            La aplicación no envía nada: escribes o llamas tú y apuntas aquí cómo va.
            {alAbrir.cuando && ` Último cambio: ${conQuien(alAbrir.quien, fechaHora(alAbrir.cuando))}.`}
          </p>
        </div>
      </div>
    </Dialogo>
  );
}
