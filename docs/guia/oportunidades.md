# Oportunidades

Oportunidades es la bandeja de lo que ha encontrado el radar y aún no está en el Pipeline. Aquí se decide qué se
prepara y qué se descarta, con los filtros, el encaje y la opinión de Hermes a la vista.

<!-- captura: oportunidades · Oportunidades por revisar con los filtros a la izquierda y la opinión de Hermes en cada fila -->

**Oportunidades**: lo que puede encajar y aún no está en el Pipeline, para decidir
**Aplicar** (pasa al Pipeline, en preparación) o **Descartar** con su motivo tipificado, desde
la propia fila. Por fecha de cierre, la más cercana primero, o por encaje o temática si se pulsa su cabecera (más abajo, «Encaje» y «Temática»). Pestañas **Por revisar**, **Sin
cribar**, **Errores**, **Descartadas** y **Desiertas** (más abajo). Lo que descartó Hermes (la criba o una ficha «No go»)
va a Descartadas **apagado**, con su motivo, junto a lo que descartó una persona, y se puede
aplicar igual. Pasadas las 50 primeras, **Ver más**. En un procedimiento en dos fases, el cierre
que se ve (y por el que se ordena) es el de la solicitud de participación mientras siga abierta. Si aún no hay plazo para la
oferta, la licitación entra en el radar con ese plazo y sale de Por revisar cuando vence.
A la izquierda, los filtros del prefiltro a la vista: opinión de Hermes (con sus cuentas), qué puntúa (más abajo,
«Qué puntúa»), comunidades autónomas (casillas; ninguna marcada, todas), importe por lote, prefijos CPV, palabras clave, palabras que descartan, tipo
de contrato y lenguas a descartar. Mientras nadie guarde los filtros del radar, que son de ejemplo,
un aviso pide «Ajusta tus CPV» y lleva a Fuentes y filtros (`de_ejemplo` en
`GET /api/licitaciones/filtros`). Empiezan como en Ajustes › Fuentes y filtros y se afinan en la
lista sin cambiar la ingesta («Volver a los del prefiltro»); se recuerdan durante la sesión. Los
prefijos CPV llevan su descripción oficial y se añaden con un buscador del vocabulario CPV: «72»
ofrece la división 72 y sus grupos, y una palabra («estadístic») los códigos que la dicen. El buscador encuentra por título, órgano, expediente o
título de un lote, sin acentos y por el principio de cada palabra («form ia» encuentra «Formación
en IA»); con **Buscar también en los pliegos descargados**, también lo que solo dice el pliego, y
la fila enseña dónde («En el PPT, pág. 12: «…»»). Cada fila lleva su **encaje** y su **temática** (0-100, con de
dónde salen al pasar el ratón). **Guardar búsqueda** guarda lo buscado y los filtros con un
nombre y cada cuánto avisar (cada día o cada semana) de las nuevas que entren en Por revisar y la
cumplan; cada persona ve las suyas en **Ajustes › Avisos** (con cuántas nuevas trajo esta semana,
pausar, borrar y «Ver en Oportunidades», que abre la lista con esa búsqueda). Una fila abre la ficha
en su página.

### Si lo que buscas no sale

Con texto escrito y sin resultados, la lista busca lo mismo entre todo lo guardado y dice qué ha pasado con cada licitación,
con el enlace a su ficha:

- **Está en otra pestaña, en el Pipeline o en Presentadas** (lo ganado y lo perdido), con un botón para ir. La búsqueda sigue
  escrita al cambiar de pestaña.
- **La esconden los filtros de esta pantalla**: es de esa pestaña y dice qué filtro no cumple. Se arregla a la izquierda.
- **Los filtros de Ajustes la dejan fuera**: no llegó a entrar en Oportunidades, y dice por qué (CPV y palabras, importe,
  comunidad, tipo de contrato, idioma o una palabra que descarta). Su ficha tiene **Seguir esta licitación** para meterla
  igualmente.
- **Ya cerró o se retiró**, con la fecha.
- **No hay ninguna guardada con ese texto**: puede que esté escrita de otra forma o que no se haya recibido. Desde ahí se va a
  la recuperación de intervalos ([El radar](radar.md#recuperar-un-periodo-de-interrupción)), por si se perdió al leerla, o a
  **Añadir a mano**.

Enseña hasta cinco, por delante las que aún se pueden mover: las abiertas, las que están en Desiertas y las ofertas en curso.
Los motivos salen de las mismas reglas que filtran, con los filtros de ahora: si se cambiaron después, el motivo puede no ser el
que la dejó fuera en su día.

### Añadir una licitación a mano

Para lo que ninguna fuente trae, **Añadir a mano** pide el enlace a su ficha o el número de expediente y busca si ya está
guardada:

- **Con el mismo enlace**, abre su ficha.
- **Con el mismo expediente**, enseña cuáles son, porque varios órganos usan el mismo número. Se abre la que sea o se dice que
  no es ninguna.
- **Si no está**, un formulario corto: expediente, título y órgano, que son obligatorios, y enlace, plazo, importe y CPV. Al
  guardarla se vuelve a mirar si hay otra con ese expediente y un órgano parecido.

Entra en **Por revisar** con la marca «añadida a mano», aunque no pase los filtros, y sirve para la ficha, el Pipeline y la
oferta como cualquier otra. Con el plazo vencido se guarda, pero no sale en la lista. Tampoco sale al filtrar por comunidad o
por lo que puntúa, porque eso no se sabe hasta que llegue de una fuente. La puede añadir quien tenga permiso de edición.

- **Los pliegos se suben a mano**, en su ficha, porque la aplicación no baja nada de un enlace escrito por una persona. Con
  ellos ya se puede generar la ficha.
- **El enlace sirve para reconocerla.** Tiene que ser el de su ficha en la PLACSP (el que lleva «idEvl») o en las plataformas de
  Madrid, Cataluña o Euskadi. Si no lo hay, se deja vacío.
- **Si después llega por una fuente oficial con ese enlace, queda una sola**: valen los datos oficiales, lo escrito a mano solo
  completa lo que no traigan, y se conservan las decisiones, los pliegos y la oferta. Desde entonces sus documentos se bajan
  como los de las demás.
- **Si llega sin que se la reconozca por el enlace**, salen las dos. Cuando el expediente coincide y el órgano se parece, llevan
  la etiqueta «posible duplicada» y el aviso está en las dos fichas. **Es la misma: unirlas** deja una sola, la que tenga
  trabajo hecho, con los datos oficiales; si no lo hay en ninguna, la oficial, en Por revisar. El enlace de la otra lleva a la
  que queda, y no se puede deshacer. Con trabajo en las dos no se unen: hay que seguir en una y descartar la otra, y al
  descartarla se quita el aviso. **Son distintas** también lo quita.
- **Corregir los datos**, en su ficha, cambia lo que se escribió, también el enlace, mientras no la traiga ninguna fuente.

## Qué puntúa

Cada fila puede llevar una etiqueta con lo que puntúa el contrato: **Solo precio** (todo puntúa con fórmulas y todo es
el precio) o **Sin memoria técnica** (todo puntúa con fórmulas y algo no es el precio). No sale ninguna si algo
depende de un juicio de valor o si no se conocen los criterios: ante la duda, sin etiqueta. La etiqueta no dice que el
pliego no pida una memoria, solo que no la puntúa: lo recuerda la nota del filtro. Al pasar el ratón por la etiqueta se
ve de dónde sale.

La etiqueta sale de la ficha de Hermes si la hay y, si no, de los criterios de la PLACSP, siempre que los puntos que
publique lleguen a 99 (por los redondeos) o usen otra escala, como sobre 10; si no publica ninguno, basta con que todos
los criterios sean de fórmula. Si la PLACSP da criterios propios a algún lote, manda la PLACSP; si no los da, pero
publica algún juicio de valor, no hay etiqueta aunque la ficha diga otra cosa. Las plataformas autonómicas no publican
los criterios: allí la etiqueta sale cuando Hermes lee el pliego.

En una licitación con lotes cuentan los lotes en juego (los de interés o, sin ellos, los del prefiltro; si no hay
ninguno, todos) y la etiqueta nombra los lotes solo cuando no vale para todo el contrato («Solo precio · lote 2»). Si
hay que presentarse a todos los lotes, la etiqueta sale solo si la cumplen todos.

En los filtros, **Solo precio** deja las de solo precio, y **Sin memoria técnica (incluye solo precio)** deja también
las que puntúan otras fórmulas. El filtro se guarda con la búsqueda guardada, que además solo avisa de lo que la cumple:
para una búsqueda con este filtro, una licitación es nueva desde que se conoce su etiqueta, aunque hubiera entrado
antes, y no otra vez cuando la ficha se regenera. El CSV de Oportunidades lleva la columna **Qué puntúa**.

En la criba, Hermes recibe los criterios del contrato y los de los lotes que encajan en el prefiltro (todos si no encaja
ninguno), hasta 10 en total y cada uno con su lote. La ficha también los enseña con su lote («Lote 2: Precio»).

## Desiertas

La pestaña **Desiertas** enseña los contratos que no se adjudicaron, para ver qué compra cada órgano y no consigue y
estar atento a si lo vuelve a publicar. Salen primero los que más se parecen a lo que hacemos.

- **Qué entra.** Cada lote (o el contrato entero, si no tiene lotes) con un resultado desierto en la PLACSP, provisional
  o definitivo, de los últimos 12 meses por la fecha del resultado, y ninguno adjudicado. Tampoco sale lo retirado de la
  PLACSP. La fila dice qué pasó («No se presentó nadie», «Se presentó 1 y
  no valió», «Se presentaron 3 y ninguna valió», «Sin dato de ofertas»), con el importe del lote y el órgano.
- **Orden.** La columna **Temática** (más abajo) dice de 0 a 100 cuánto se parece el lote desierto a lo que hemos presentado.
  Van primero los más parecidos y, a igual temática, los más recientes. Pulsando **Fecha** o **Temática** se cambia el orden,
  otro clic lo invierte y se recuerda durante la sesión. Sin perfil de empresa ni nada presentado, va por fecha.
- **Temática mínima** deja solo los que llegan a 20, 40, 60 u 80. De serie no filtra; con un mínimo, lo que no tiene dato no sale.
- **Encaje.** El que tendríamos en ese contrato con nuestros datos de hoy, para saber si vale la pena preguntar al órgano. Al
  pulsar el número se abre cómo sale, en puntos. No es el de la ficha: aquí no opina Hermes, no hay plazo que mida la capacidad
  y, en vez de la competencia, cuenta el hueco que dejó el contrato.

  | Criterio | Máximo | De dónde sale |
  |---|---|---|
  | Temática | 35 | La de la columna |
  | Solvencia y medios | 20 | Los requisitos publicados que tocan a ese lote (o a todos, si había que ir a todos) |
  | Hueco | 15 | 12 si no se presentó nadie y 7,5 si ninguna oferta valió; 3 más si al órgano se le quedaron desiertos otros 2 contratos o más en 12 meses |
  | Economía | 15 | El importe frente al de las que ganamos |
  | Historial | 15 | Lo que ganamos con ese órgano. Hacen falta 5 licitaciones con resultado |

  Sin temática no hay encaje y sale «—»: nada diría si el contrato es de lo nuestro. Lo demás que no tiene datos no
  cuenta, y con un excluyente que no cumplimos no pasa de 20, igual que en [Encaje](#encaje). No se ordena por esta
  columna: solo se calcula en las filas que se ven. Si el órgano lo vuelve a publicar, puede pedir otra cosa.
- **Filtros.** Valen los de Oportunidades que tienen sentido en algo ya resuelto: la búsqueda, la comunidad autónoma,
  el importe por lote, los CPV, las palabras clave y las que descartan, el tipo de contrato y las lenguas. No valen la
  opinión de Hermes, «Qué puntúa» ni la búsqueda en los pliegos. Sin CPV ni palabras clave, entra cualquier tema.
  La lista enseña como mucho 1.000 filas: si hay más, afina los filtros para ver el resto.
- **Cómo contactar con el órgano.** Debajo del órgano salen su teléfono y su correo, como enlaces para llamar y
  escribir, para preguntarle si volverá a publicar el contrato. Salen del perfil del órgano en la PLACSP, que no los
  publica siempre: las plataformas autonómicas no los traen, y entonces la fila enseña **Ver contacto en la plataforma**,
  que abre la ficha en la plataforma que publica, donde puede constar. Lo que ya estaba guardado los tendrá cuando
  llegue otra versión de la licitación o al recargar el histórico. No van en el resumen por correo ni llegan a Hermes.
- **Cómo va el contacto.** Cada fila dice si está **Sin contactar**, **Contactado**, **Respondió**, **Invitados** (nos han
  invitado a presentar oferta) o **Descartada**, con quién lo apuntó y cuándo. Al pulsarlo se cambia y se deja una nota de hasta
  280 caracteres. Lo apuntan `editor` y `admin`; un `lector` solo lo ve. La aplicación no envía nada: escribe o llama la
  persona. Si dos lo cambian a la vez, el segundo ve lo que puso el primero antes de guardar lo suyo. Lo apuntado no llega a
  Hermes ni al resumen por correo, y no se escribe en las carpetas de Drive: solo va, con el resto de la base, en la
  [copia de seguridad](../operar/drive.md#copia-de-seguridad), si la tienes activada.
- **Ya contactado por otra desierta.** Sale cuando alguien ya habló con ese órgano por otro contrato o por otro lote, para no
  escribirle dos veces; al abrir el contacto se ve por cuál, quién y cuándo. El órgano se reconoce por su NIF o, si no lo
  publica, por su nombre junto al del organismo del que depende. Si se descarta una después de hablar con el órgano, el
  aviso sigue; una **Descartada** sin haberle escrito no cuenta como contacto.
- **Contacto con el órgano**, en los filtros, deja solo los estados que marques.
- **Avisarme si vuelve a salir.** Es un botón por fila, para `editor` y `admin`. Desde entonces, y como mucho una vez
  por hora, la plataforma busca entre lo que el mismo órgano ha publicado después (anuncios previos y licitaciones en
  plazo) algo que se parezca por objeto, con la misma regla que los antecedentes de la ficha. Lo que encuentra entra en
  **Por revisar** con la etiqueta **quedó desierta antes**, y ningún descarte automático lo mueve. Sale aunque no pase
  los filtros del tema (CPV y palabras), el importe, el tipo de contrato ni las lenguas; la comunidad, la búsqueda, «Qué
  puntúa» y la opinión que elijas en la lista sí se le aplican. Una búsqueda guardada solo avisa de ello si la cumple
  entera. Si una desierta se sigue, su fila enseña **Ver la nueva** en cuanto sale algo. Hace falta que la PLACSP
  identifique al órgano.
- **La coincidencia puede no ser la buena.** Que se parezca no es que sea la misma licitación, así que, aunque ya haya
  salido algo, se sigue buscando por si aparece otra más parecida. Se deja de buscar si la desierta acaba adjudicada o
  si pasa de los 12 meses; si vuelve a ser desierta, se retoma.
- **Solo se detecta lo que se vuelve a publicar.** Si el órgano contrata lo mismo por otra vía (un contrato menor, una
  adjudicación directa que no pasa por la PLACSP), no hay nada que ver.

Las desiertas del sector que se acaban de conocer y las que vuelven a salir también llegan en el
[resumen por correo](plazos-y-avisos.md), que va por fecha y no mira la temática.

## Oportunidades por estado

**Oportunidades**: lista por estado con cuántas hay en cada uno, una pestaña por estado:
**Mi mesa** (en preparación), **Por decidir** (Hermes ya dejó la ficha y no se descartó
sola), **Nuevas** (cribadas, a la espera de que Hermes lea los pliegos), **Errores**,
**Descartadas (en plazo)** y, solo si las hay, **Sin cribar**. **Errores** son las nuevas
en plazo que el proceso automático ya no saca adelante solas, con el motivo en la fila y en
la ficha: ningún pliego se pudo bajar (ni queda ninguno por bajar), la Biblioteca no puede
leer los pliegos (escaneados o dañados) o Hermes no hizo la ficha en sus tres rondas. La
marca se recalcula en cada vuelta del radar, así que sale sola de Errores cuando se arregla
(y no tapa una ficha ya hecha). **Reintentar** vuelve a poner en cola los pliegos con error o
pide otra ficha; con pliegos ilegibles no sirve y la ficha propone subir uno legible o
descartar. Al registrar la presentación sale de aquí y pasa a la vista
**Presentadas**, que filtra por resultado (pendiente, ganada, perdida…). Por defecto se
ven Nuevas, Ficha por revisar y En preparación. La ficha no se aprueba: vale desde que llega. Con
búsqueda, comunidad autónoma (por su NUTS; por defecto, todas) y orden por plazo, importe o llegada. El orden por plazo es por el **próximo plazo**: en los
procedimientos en dos fases, la solicitud de participación mientras siga abierta (cierra antes
que la oferta) y, si no, la oferta; lo vencido va al final. Cada fila enseña lo que hace falta para
decidir sin abrirla: importe, plazo con su fecha y su hora, que no es la misma en todas
(«en 2 días · mié 7 oct · 14:00», y «(13:00 Canarias)» si la empresa está allí: la PLACSP publica la hora peninsular), semáforo de
requisitos, opinión de Hermes («Encaja», «Encaja con dudas» o «No encaja»; si la licitación ya tiene ficha,
la opinión de la ficha, con los pliegos leídos, manda sobre la de la criba, en la lista y en la
cabecera de la ficha) y su motivo a la vista, lotes de interés, si ya tiene
ficha por revisar y si es nueva desde la última visita. Si la lista sale vacía
pero hay candidatas sin cribar, lo dice y ofrece verlas o cribarlas. En «Sin cribar»
solo hay licitaciones abiertas con fecha límite: la que cierra (plazo vencido, adjudicada o anulada)
antes de que la IA la vea sale sola, y si un lote de criba falla sus candidatas vuelven
a la cola.

## Encaje

**Encaje**: de 0 a 100, siempre con su desglose («Encaje 82 · cómo sale» en el Resumen de
la ficha y delante de «¿Merece la pena?»). Cada criterio enseña sus puntos sobre el máximo («21 de 30»), y al pasar el ratón
por el encaje en la lista salen los mismos:

| Criterio | Máximo | De dónde sale |
|---|---|---|
| Tema y opinión de Hermes | 30 | La opinión de Hermes mezclada con lo que se parece el CPV al del perfil y al de nuestras presentadas (barra lavanda) |
| Solvencia y medios | 20 | Requisitos cumplidos, todo; por confirmar, la mitad; no cumplidos, nada |
| Competencia | 15 | Ofertas esperadas por las adjudicaciones de CPV parecido; menos si el órgano lo gana casi siempre otra empresa |
| Economía | 15 | El importe frente al de las que ganamos |
| Capacidad | 10 | Ofertas en preparación que cierran a ±7 días |
| Historial | 10 | Lo que ganamos con ese órgano, acercado a la tasa global si son pocas. Hacen falta 5 licitaciones con resultado (ganada, perdida o excluida); los lotes de una misma cuentan como una |

- **Ordenar la lista.** Al pulsar **Encaje** salen primero las más altas de todas, no solo de las 50 que se ven; otra vez, las más
  bajas; y con **Cierre** se vuelve a la fecha (otra vez, la más lejana primero). **Temática** ordena igual que Encaje. Las que no tienen dato van al final y los
  empates, por fecha de cierre. Se recuerda durante la sesión y el CSV sale en el mismo orden, pero no se guarda en las
  búsquedas. Si nadie elige, va por fecha de cierre hasta que la calibración dice que el encaje ordena como decidimos;
  entonces va por encaje, lo dice y la primera vez que se pulsa **Encaje** ya invierte.
- **Un criterio sin datos no cuenta** y el máximo baja. Con 59,6 puntos de 85, el encaje es 70, que es lo mismo sobre 100.
- **Elegibilidad no da puntos.** Dice «Cumple», «Por confirmar» si hay requisitos sin cumplir o sin comprobar que no cierran el
  paso, o «Tope 20»: con un excluyente que no cumplimos, el encaje se queda en 20 como mucho («no elegible»).

`GET /api/licitaciones/encaje/calibracion` da su AUC frente a lo que decidimos (cada oferta, sin contar su propia propuesta, y con 20
preparadas y 20 descartadas como mínimo): hasta 0,75 la lista no va por encaje si nadie lo pide. Hermes no ve el
encaje (saldría de su propia opinión).

## Temática

**Temática**: de 0 a 100, cuánto se parece el tema a lo que hemos presentado, ganado o no. Es una medida aparte del encaje y no
lleva la opinión de Hermes: una licitación muy de lo nuestro que Hermes descarte por solvencia sale baja en Encaje y alta aquí.

- **El título pone hasta 60 puntos**: lo que se parece a la oferta presentada que más se le parece. Cuentan más las palabras poco
  corrientes. No cuentan las del nombre del órgano, salvo que sean el tema del otro contrato, ni las islas y las provincias,
  que dicen dónde es y no de qué. Con títulos de dos o tres palabras se equivoca más.
- **El CPV pone hasta 40**: 40 si es el mismo que uno del perfil de empresa o de lo presentado, 24 si coinciden las cuatro
  primeras cifras y 8 si coinciden las dos primeras.
- **Con lotes** cuentan los de interés o, sin ellos, los del prefiltro; si no hay ninguno o hay que ir a todos, todos.
  Vale el que más se parezca.
- **Si falta una de las dos partes, cuenta solo la otra**, y sin ninguna sale «—». El título no se compara con ofertas en otra
  lengua: en una licitación en catalán, si no hemos presentado ninguna en catalán, cuenta solo el CPV. De un título en dos
  lenguas se lee cada una por su lado.

Al pasar el ratón por el número se ve a qué oferta nuestra se parece más y cuántos puntos pone cada parte. El CSV lleva la columna
**Temática (0-100)**.
