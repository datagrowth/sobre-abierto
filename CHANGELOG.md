# Registro de cambios

Todos los cambios importantes de Sobre Abierto se anotan aquí. El formato sigue
[Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/) y el proyecto usa
[versionado semántico](https://semver.org/lang/es/).

## [Sin publicar]

## [0.5.0] - 2026-12-24

### Añadido

- **Pestaña «Proveedores» en la Biblioteca**: a quién pedir cada cosa, agrupado por caso (el tema o la necesidad que cubre), con qué
  ofrece, precio orientativo, enlace, contacto y notas. Se filtra por caso y se busca. Cada proveedor es una nota de Drive con el
  tipo nuevo `proveedor`: se añade desde la web o a mano, con una plantilla. Las notas sin tipo que ya estén en la carpeta
  «Proveedores» de Conocimiento pasan a ser de este.
- **El buscador de Oportunidades explica por qué no sale algo**: si está en otra pestaña o en el Pipeline, qué filtro la dejó
  fuera (los de la pantalla y los de Ajustes, por separado), si ya cerró o si no hay ninguna guardada. Antes solo decía que no
  había nada.
- **Añadir a mano una licitación que no trae ninguna fuente**, desde Oportunidades. Primero busca si ya está guardada, por su
  enlace o su expediente. Entra en Por revisar con la marca «añadida a mano» y, si después llega por una fuente oficial con el
  mismo enlace, queda una sola con los datos oficiales y el trabajo hecho. Hasta entonces, lo escrito se corrige en su ficha.
- **Días sospechosos, en Ajustes › Fuentes y filtros**: los laborables de los últimos 90 días en que una fuente de la PLACSP trajo
  muchas menos licitaciones de lo normal. La aplicación pide sola su recuperación y, además, relee cada mes una vez al cerrar.
  Hasta ahora, un hueco que la ingesta no hubiera registrado solo se descubría buscando a mano. Al actualizar se releen los
  meses cerrados de los últimos 90 días, unos seis archivos.
- La recuperación de intervalos dice por dónde va cada descarga («Descargando: 120 MB de 400 MB», o solo lo
  bajado si la fuente no dice cuánto pesa) con la hora del último avance. Antes, mientras bajaba el archivo de un
  mes, todos los contadores estaban a 0 y parecía un fallo.
- **Subir la memoria presentada desde la tarjeta del Pipeline**, sin entrar en la pestaña Oferta de la ficha. Si el pliego pide una
  memoria por lote, primero se elige el lote.
- **Ordenar Oportunidades por encaje o por cierre** pulsando la cabecera. Ordena toda la lista, no solo las 50 primeras, y el
  CSV sale en el mismo orden. Las cabeceras que ordenan llevan una flecha antes de pulsarlas, también en las demás listas.
- **Columna «Temática» en Oportunidades**, de 0 a 100: cuánto se parece el tema a lo que hemos presentado, por el título y el CPV y
  sin la opinión de Hermes. Se puede ordenar por ella, dice a qué oferta nuestra se parece más y sale en el CSV.
- **Desiertas, por parecido**: la columna «Temática» también está en Desiertas, y salen primero las que más se parecen a lo que
  hemos presentado. Pulsando «Fecha» se vuelve al orden de antes, y con «Temática mínima» se quitan las que se parecen poco. El
  resumen por correo no cambia.
- **Encaje de una desierta**: una columna dice qué encaje tendríamos en ese contrato con nuestros datos de hoy, y al pulsarla se ve
  cómo sale en puntos. Cuenta el tema, la solvencia, la economía, el historial y el hueco que dejó: más si no se presentó nadie o si
  al órgano se le quedan desiertos varios. El encaje de Oportunidades no cambia.
- **Seguimiento del contacto con el órgano de una desierta**: sin contactar, contactado, respondió, invitados o descartada, con
  quién y cuándo, una nota corta y un filtro. Si ya se contactó con ese órgano por otra desierta, la fila lo avisa. La aplicación
  no envía nada, y lo apuntado no llega a Hermes ni al resumen por correo.
- **Aviso de posible duplicada** cuando la añadida a mano y una oficial tienen el mismo expediente y un órgano parecido, pero no
  el mismo enlace. Una persona las une en una sola, sin perder el trabajo hecho, o dice que son distintas.

### Cambiado

- El botón de la carpeta en las tarjetas del Pipeline dice «Drive»: abre la carpeta y no sirve para subir archivos.
- **El desglose del encaje, en puntos**: cada criterio dice los que consigue sobre su máximo («21 de 30») y el total explica el
  encaje, también cuando falta algún dato o hay un excluyente que no cumplimos. Antes salían el peso y una nota de 0 a 100, que
  no eran los puntos. La elegibilidad dice «Cumple», «Por confirmar» o «Tope 20». El encaje no cambia.
- En el desglose del encaje, el criterio «Temática» pasa a llamarse «Tema y opinión de Hermes», para no confundirlo con la columna
  nueva. Se calcula igual.

### Corregido

- En la recuperación de intervalos ya no sale «próximo intento» con una hora que ya ha pasado: dice que está en cola. Al reintentar
  un mes tampoco sigue saliendo el error del intento anterior, y un fallo al apuntar el avance ya no tira la descarga.
- Con menos de 5 ofertas resueltas, el historial ya no cuenta en el encaje. Antes contaba desde la primera, y si las pocas que
  había eran perdidas o excluidas restaba en todas las licitaciones, también en las de órganos a los que nunca se ha ofertado.
  Ahora sale «sin datos», con las que hay («3 de 5»), y su peso se reparte. Los lotes de una licitación cuentan como una.
- El Pipeline marca las ofertas que se han quedado sin presentar: con el plazo pasado, la tarjeta de «En preparación» o «Lista para
  firmar» dice «Plazo vencido» con la fecha y ofrece registrar la presentación o descartarla. Antes seguía ahí como si nada.
- En un procedimiento en dos fases, el cierre que enseñan y ordenan las tarjetas y la Lista del Pipeline es el de la solicitud de
  participación mientras siga abierta, como en Oportunidades. Su CSV la trae en una columna aparte.
- Los filtros de Oportunidades ya no se meten en la tabla: con un CPV o una palabra larga, toda la columna se ensanchaba. Ahora
  el texto que no cabe se corta con «…», se lee entero al pasar el ratón y la «X» para quitarlo sigue a la vista.

### Para actualizar

- No hay variables nuevas ni cambian las herramientas ni las skills de Hermes.
- El primer arranque crea tablas e índices nuevos: con unas 200.000 licitaciones son unos segundos.
- Después se releen solos los meses cerrados de los últimos 90 días, unos seis archivos de entre media hora y una hora cada uno.
  Mientras tanto es normal ver días sospechosos y recuperaciones en marcha.
- El encaje puede cambiar en las instalaciones con menos de 5 ofertas resueltas, porque el historial deja de contar.
- Las notas sin tipo que estén en la carpeta «Proveedores» de Conocimiento salen en la pestaña nueva y dejan de contar como
  experiencia propia al buscar huecos de la Biblioteca.
- Haz una copia antes, como siempre: unir dos licitaciones duplicadas no se puede deshacer, y la 0.4.0 no enseña el seguimiento del
  contacto de las desiertas.

## [0.4.0] - 2026-12-22

### Añadido

- **Clave de origen de cada licitación**, sacada del enlace a su ficha en la PLACSP, la Comunidad de Madrid,
  Cataluña o Euskadi. Es la base para reconocer el mismo expediente cuando llegue por más de una fuente. No activa fuentes
  nuevas. La primera vez que arranca, rellena la clave de lo ya guardado.
- **El BOE como fuente del radar**, apagada de serie (`LICITACIONES_FUENTE_BOE`). Trae las licitaciones que anuncian el
  Estado y sus entidades aunque la PLACSP deje de publicar, y se completan solas cuando llegan sus datos. Con
  `comparar` se leen los anuncios sin guardar licitaciones. Las formalizaciones no se leen, y lo que no se sabe leer
  queda apuntado para revisarlo.
- **Lo que anuncia el BOE, en Ajustes › Fuentes y filtros**: cuántos anuncios están ya en la PLACSP, cuántos solo en el
  BOE y cuáles hay que revisar a mano. La ficha de cada licitación dice si la ha anunciado el BOE.
- **La Comunidad de Madrid como fuente directa del radar**, apagada de serie (`LICITACIONES_FUENTE_MADRID`). Lee su
  portal cada 15 minutos en vez de esperar a la copia diaria de la PLACSP, y sigue si ella se para. Si es el portal el que
  no responde, manda la copia de la PLACSP hasta que vuelve. Ajustes › Fuentes y filtros dice qué licitaciones no están
  en la PLACSP y con cuánto adelanto llegan, también en modo `comparar`.
- **Cataluña como fuente directa del radar**, apagada de serie (`LICITACIONES_FUENTE_CATALUNA`). Lee cada día sus datos
  abiertos de contratación: las licitaciones que la PLACSP no llega a recoger, los plazos ampliados y el presupuesto y los
  CPV de cada lote. De las oportunidades en plazo lee además, de noche, los pliegos, y los criterios y la solvencia, que
  la PLACSP no da de las catalanas.
- **Euskadi como fuente directa del radar**, apagada de serie (`LICITACIONES_FUENTE_EUSKADI`). Lee cada 3 horas lo que está
  abierto en la contratación pública de Euskadi, también lo que la PLACSP no recoge, y la ficha de cada licitación nueva o
  cambiada: los CPV, los lotes, la hora del plazo, los pliegos con sus anexos y aclaraciones, y los criterios. Al
  juntarla con la copia de la PLACSP, los lotes a los que esta da códigos propios se reconocen por su nombre, y un mismo
  pliego con dos direcciones sale una vez.
- **Una sola licitación aunque llegue por varias fuentes**: si comparten la clave de origen, los datos se juntan en la
  que ya existía, con su id, su carpeta y su ficha. Manda la plataforma que publica el expediente y las demás completan
  lo que no trae; las adjudicaciones no se cuentan dos veces. Si una fuente da el título en castellano y otra en otra
  lengua oficial, vale el de castellano, que es en el que buscan los filtros.
- **Registro de lo que tarda**: cada petición de la web que pasa de un segundo queda en el log del monitor («petición
  lenta») con su ruta y lo que tardó, para saber qué pantalla va lenta. No lleva nombres, búsquedas ni contenidos.
- **Aviso cuando el desglose del precio no suma el presupuesto**: si a las líneas que leyó Hermes les falta una parte del
  contrato, la Revisión dice cuánto y el importe total no sale en los documentos, en los valores a teclear ni en el
  registro hasta que alguien lo mira y lo acepta. Antes salía un total incompleto sin avisar.
- **El total completo de la oferta**: el guion distingue lo que se oferta, lo que el pliego paga a precio cerrado y si se
  pide un importe único para todo. El total, sin y con impuesto, se ve al escribir el precio y es el mismo en la hoja de
  datos, los valores a teclear y el registro. Si a Hermes le faltó una parte, primero se le pide que vuelva a mirar el
  pliego y, si sigue sin cuadrar, dos botones la resuelven con la diferencia ya calculada.
- **Ofertas en porcentaje**, como una comisión de agencia: el porcentaje se escribe y se guarda como tal, con el mínimo, el
  máximo y los decimales del pliego, y llega así a la hoja de datos, los valores a teclear y el registro. El 0 % vale como
  oferta. Al escribirlo se ve lo que se ingresaría como mucho. Antes solo se podía guardar un importe en euros.
- **Los puntos del precio mientras lo escribes**: exactos si la fórmula no depende de los demás y, si depende, según lo que
  oferte la mejor rival, con las bajas de contratos parecidos o con el importe que pongas. Hermes clasifica la fórmula y la
  plataforma la contrasta con el texto del pliego: si no casan, no da puntos hasta que alguien la elija.

### Corregido

- **La plataforma ya no se queda congelada varios segundos** al abrir Hoy, Oportunidades, Pipeline, la Mesa o una
  oferta, ni después de guardar. Con cientos de miles de adjudicaciones, el histórico de precios se releía entero por
  cada oferta y las veces que una barrera dejó fuera a la empresa se recontaban desde cero en cada pantalla; ahora se
  guardan en memoria. También son inmediatos el estado de las fuentes y los usos de cada nota de la Biblioteca.
- Mientras Hermes trabaja en una oferta o el radar trae licitaciones, la pantalla abierta ya no se vuelve a pedir entera
  por cada aviso del servidor: los que llegan seguidos se juntan, con una recarga cada segundo y medio como mucho.
- Abrir Oportunidades después de un reinicio, o cuando llevaba horas sin abrirse, ya no espera a que se recalcule si el
  encaje ordena como decide la empresa: se prepara en segundo plano sin parar el servidor.
- La Biblioteca cuenta también las ofertas de licitaciones de plataformas agregadas al decir en cuántas se ha usado
  una nota; antes solo contaba las de perfiles de contratante.
- El precio sugerido y el umbral de anormalidad salen también en la Revisión de un contrato sin lotes. Antes solo salían en
  Decisiones.
- Se reconocen más fórmulas de precio: las que llevan subíndices, las de los editores de ecuaciones y «oferta económica más
  baja / oferta». Antes salían como «Fórmula de precio no reconocida».
- Las licitaciones en dos fases (procedimiento restringido) entran en el radar mientras se pueda pedir participar. Antes
  no salían hasta que se publicaba el plazo de la oferta, cuando ya solo podía presentarla quien lo había pedido.
- Cuando la PLACSP vuelve a publicar un expediente agregado con otro número, se actualiza la licitación que ya había en
  vez de crear otra y dejar la primera parada en su última fase. Las parejas ya guardadas no se juntan.
- El plazo de la oferta ya no sale como «Solicitud de participación» en los contratos de una sola fase. Algunas
  plataformas, como la de la Comunidad de Madrid, repiten la misma fecha en los dos campos; lo ya guardado se corrige al
  arrancar.

### Para actualizar

- Reinicia Hermes con la cola quieta: cambian la herramienta del guion y su skill. `install.sh --actualizar` lo hace solo;
  hasta entonces, los trabajos que la usan esperan sin gastar intentos.
- Las cuatro fuentes nuevas llegan apagadas. Para probar una, pon su variable en `comparar` en el `.env`: Ajustes › Fuentes y
  filtros dice qué traería sin guardar licitaciones. Con `1` se activa.
- El primer arranque puede tardar unos segundos más: crea las tablas nuevas y rellena la clave de origen de lo ya guardado.
- Los guiones ya hechos siguen valiendo. Para ofertar en porcentaje o ver las partes a precio cerrado hay que volver a
  extraer el guion; para los puntos del precio basta con elegir la fórmula en la oferta.
- Haz una copia antes, como siempre: si vuelves a la 0.3.0, esa versión no lee los guiones ni las decisiones de una oferta que
  lleven datos nuevos (partes fijas, porcentaje o la fórmula de los puntos) y salen como si no estuvieran.

## [0.3.0] - 2026-12-22

### Añadido

- **Recuperación de intervalos PLACSP** por fuente y días UTC, automática ante bloqueos de fechas conocidas
  y solicitada por administradores. Reutiliza archivos oficiales, conserva progreso y procesa sus datos sin
  filtro sectorial. Las instantáneas recuperadas no acreditan la continuidad del feed; la auditoría vuelve a
  contar las semanas de publicación afectadas.

### Corregido

- **Recuperación de la ingesta PLACSP por fuente**: el límite de páginas ya no da por cubierto un tramo
  pendiente. La marca confirmada y la última novedad observada se separan; la recuperación y sus errores
  quedan guardados y se reanudan tras un reinicio. Las marcas de versiones anteriores se muestran como
  referencias sin verificar: no acreditan huecos anteriores. Estado indica la cobertura confirmada y lo
  pendiente de recuperar, incluso si la cabecera del feed responde con un 304.
- Los cambios de las páginas quedan en una cola de prefiltro y revisión de lotes persistente, para que
  un fallo transitorio no deje licitaciones sin procesar. Las retiradas se conservan aunque lleguen antes
  del alta; una versión más antigua no puede reabrirlas ni generar avisos de cambio de estado.
- Cada fuente tiene planificación y reintentos independientes; las solicitudes manuales durante una vuelta
  conservan el turno pendiente. El histórico ordinario y una recuperación por archivos no compiten entre sí.

## [0.2.0] - 2026-12-21

### Añadido

- **Etiquetas «Solo precio» y «Sin memoria técnica» en Oportunidades**: cada fila dice qué puntúa el contrato.
  «Solo precio» es que todo puntúa con fórmulas y todo es el precio; «Sin memoria técnica», que todo puntúa con
  fórmulas y algo no es el precio. No sale ninguna si algo depende de un juicio de valor o si no se conocen los
  criterios. Sale de la ficha de Hermes si la hay y, si no, de la PLACSP, siempre que los puntos que publique lleguen a
  99 (por los redondeos) o usen otra escala, como sobre 10; si no publica ninguno, basta con que todos los
  criterios sean de fórmula. Si la PLACSP da criterios propios a algún lote, manda la PLACSP; si no los da, pero publica
  algún juicio de valor, no hay etiqueta aunque la ficha diga otra cosa. Con lotes, cuentan los que están en juego, y si
  hay que presentarse a todos, solo sale si los cumplen todos. Las plataformas autonómicas no publican los criterios:
  allí sale cuando Hermes lee el pliego.
- **Filtro «Qué puntúa»** en la lista de Oportunidades (**Solo precio** y **Sin memoria técnica**, que incluye las de
  solo precio). Se guarda con las búsquedas guardadas, y para una con este filtro una licitación es nueva desde que se
  conoce su etiqueta, aunque hubiera entrado antes.
- El CSV de Oportunidades lleva la columna **Qué puntúa**.
- **El resumen por correo sale los días que elijas**: uno, varios o todos (Ajustes › Avisos, «Qué días sale»). Siempre
  queda al menos uno marcado, y sale una sola vez al día. Cuenta lo ocurrido desde el último resumen que le llegó al
  menos a una persona, en lugar de contar siempre los 7 últimos días; si de ese hace 8 días o más, cuenta los 7 últimos.
- **Sección «Solo precio» en el resumen**: las nuevas en las que solo puntúa el precio, hasta 10 y un «y N más» que abre
  Oportunidades. Si solo lo cumplen algunos lotes, la fila los nombra. Se activa o se quita en Ajustes › Avisos, como el
  resto; el resumen ya configurado la lleva activada.
- **Pestaña «Desiertas» en Oportunidades**: los contratos (por lote) que quedaron desiertos en los últimos 12 meses,
  con los filtros de Oportunidades que valen para algo ya resuelto (búsqueda, comunidad, importe por lote, CPV,
  palabras, tipo de contrato y lenguas) y qué pasó en cada uno («No se presentó nadie», «Se presentaron 3 y ninguna
  valió»). Lo adjudicado después o retirado de la PLACSP no sale. Cada fila enseña el teléfono y el correo del órgano
  (enlaces para llamar y escribir) para preguntarle si volverá a publicarlo; las plataformas autonómicas no los traen
  y allí sale un enlace a su ficha en la plataforma. No van en el resumen ni llegan a Hermes.
- **«Avisarme si vuelve a salir» en las desiertas** (para `editor` y `admin`): como mucho una vez por hora se busca si el
  órgano ha publicado después algo parecido, con la regla de los antecedentes. Lo que aparece entra en Por revisar con
  la etiqueta **quedó desierta antes**, y ningún descarte automático lo mueve. Sale aunque no pase los filtros del tema,
  el importe, el tipo de contrato ni las lenguas; la comunidad, la búsqueda, «Qué puntúa» y la opinión sí se le aplican.
  Como lo parecido puede no ser lo mismo, se sigue buscando aunque ya haya salido algo, hasta que la desierta se
  adjudique o pasen los 12 meses. Solo detecta lo que se vuelve a publicar en la PLACSP.
- **Sección «Desiertas» en el resumen**: primero lo que vuelve a salir (con la fecha en que quedó desierta y su cierre) y
  después las desiertas de tu sector que la plataforma ha conocido desde el último resumen, hasta 10 filas y un «y N más»
  que abre la pestaña. Se activa o se quita en Ajustes › Avisos («Desiertas: las de tu sector y las que vuelven a
  salir»); el resumen ya configurado la lleva activada.

### Corregido

- **Las licitaciones que Hermes criba después del correo no se avisaban nunca**: la novedad contaba desde que la
  plataforma la encontraba, así que un correo que salía entre ese momento y la criba las dejaba fuera, tanto en las
  búsquedas guardadas como en el resumen. Ahora cuentan desde la criba, cuando pasan a Por revisar.
- **En la criba, Hermes no veía los criterios de cada lote**: solo llegaban los del contrato y los de los lotes se
  perdían. Ahora recibe también los de los lotes que encajan en el prefiltro (todos si no encaja ninguno), hasta 10
  criterios en total y cada uno con su lote.
- **Lo que se publicaba tarde no salía en «Novedades» del resumen**: los competidores que seguimos que ganan algo y
  los órganos que seguimos que publican contaban desde la fecha del órgano, y si la PLACSP lo daba de alta días
  después, el resumen ya había pasado. Ahora cuentan desde que la plataforma lo conoce, salvo lo publicado oficialmente
  más de 60 días antes del resumen anterior, que no sale. Una novedad ya avisada no se repite si llega otra versión o se
  recarga el histórico.
- **Las búsquedas guardadas avisaban de renovaciones de otro tema**: una licitación con la etiqueta «renovación que
  seguías» entraba en las de todo el mundo, aunque no cumpliera la búsqueda. Ahora solo cuenta si la cumple, igual que
  lo que vuelve a salir de una desierta. En Por revisar se sigue viendo siempre.
- **Un fallo al preparar una sección del resumen dejaba el correo sin las demás**: ahora esa sección dice que no se ha
  podido preparar esta vez y el resto sale igual.
- **Los filtros con muchas palabras hacían lenta la lista de Oportunidades**: las palabras se preparan una sola vez, y no
  por cada licitación.

### Cambiado

- Dependencias al día, con avisos de seguridad corregidos: `vite` 8.4.4, `ws` 8.23.3, `engine.io` 6.6.13,
  `engine.io-client` 6.6.9, `socket.io-adapter` 2.5.9, `fast-xml-parser` 5.12.1 y `semver` 7.8.6 (más `rolldown`
  1.5.1, `fast-xml-builder` 1.3.2 y `@oxc-project/types` 0.163.0, que exigen los anteriores). Con ellos vuelve a
  pasar la comprobación `npm audit` del CI.
- Actualización de un grupo de 23 dependencias, incluida `fflate` 0.8.4; se adaptan las pruebas de archivos
  comprimidos maliciosos sin cambiar los límites de seguridad.
- El CSV de Oportunidades se descarga mucho más rápido en listas largas.
- La ficha enseña cada criterio de la PLACSP con su lote («Lote 2: Precio») cuando lo tiene.
- El resumen por correo estrena asunto («Hermes: tu resumen del dd/mm/aaaa»), título («Qué hay de nuevo y qué cierra
  pronto») y su sección de novedades se llama «Novedades». En Ajustes › Avisos pasa a llamarse «Resumen por email».
- Las búsquedas guardadas con aviso semanal salen el primer día marcado del resumen.
- Las renovaciones que sigues en Mercado › Vencimientos dejan Por revisar cuando cierran: antes se quedaban aunque ya no
  se pudiera presentar oferta.

### Para actualizar

- Basta cambiar la versión y desplegar: no cambian las skills ni las herramientas del MCP (no hace falta
  reiniciar Hermes). Lo que ya estaba guardado se completa con su siguiente versión en la PLACSP o al recargar el
  histórico. Hasta entonces, una licitación antigua con lotes solo lleva etiqueta si la da la ficha de Hermes, porque
  no se guardaban los criterios de cada lote; una sin lotes la lleva si los criterios guardados bastan para saberla.
- Para que el contacto del órgano salga en las desiertas ya guardadas, recarga el histórico: lo guardado antes no lo
  trae y solo lo completa la siguiente versión de cada licitación en la PLACSP.
- El primer arranque puede tardar unos segundos más: crea automáticamente las columnas e índices nuevos de la base de
  datos, incluidos los que usa la lista de desiertas.
- Si vuelves a la versión anterior, pausa antes las búsquedas guardadas con el filtro «Qué puntúa»: esa versión no lo
  conoce, lo ignora y avisaría de más.
- Se conserva el día elegido del resumen: pasa a ser el único día marcado, y se pueden añadir más en Ajustes › Avisos.
  El día en que se actualiza no sale otro resumen si ya había salido uno.
- Si vuelves a la versión anterior, el resumen conserva los destinatarios, la hora y las demás secciones, pero sale solo
  el primer día marcado y sin las secciones «Solo precio» y «Desiertas». Al actualizar de nuevo se recuperan esas
  secciones y, si no cambiaste el día, también los demás días.

## [0.1.4] - 2026-11-25

### Corregido

- **Un despliegue podía dejar la plataforma parada**: `hermes-init` revisa los permisos del volumen de Hermes con
  Hermes en marcha, y si Hermes borraba un temporal suyo justo mientras `find` lo recorría, `find` salía con error,
  `hermes-init` acababa en fallo y el monitor y la sincronización con Drive, que esperan a que termine bien, se
  quedaban sin arrancar. Ahora cada revisión se repite hasta dos veces más antes de dar el error por bueno: el temporal
  que desapareció ya no sale en la siguiente pasada, y un error que se repite sigue parando el arranque.

### Cambiado

- Dependencias al día: imagen base `node:26.13.1-bookworm-slim`, `rclone` 1.76.0, `chokidar` 6, `dotenv` 18,
  `fast-xml-parser` 5.12.0 y la action `docker/login-action` 4.8.0.

### Para actualizar

- Basta cambiar la versión y desplegar: no cambian las skills ni las herramientas del MCP (no hace falta
  reiniciar Hermes).

## [0.1.3] - 2026-11-24

### Corregido

- **La web y el MCP se bloqueaban con ofertas en preparación**: al pintar las listas (Oportunidades, pipeline y
  Hoy) se comprueban las citas literales de los requisitos de cada oferta en preparación, y cada cita lanzaba una
  búsqueda por palabras que recorre toda la Biblioteca, filtre o no por los pliegos de la licitación. Con una
  Biblioteca de cientos de miles de trozos eran segundos por oferta en cada vista, con el servidor sin atender
  nada más: el healthcheck fallaba y el proxy devolvía 404 a ratos. Ahora las citas se comprueban en los trozos
  de los pliegos de la licitación, leídos una vez: unas 30 veces menos por oferta en una instalación real (de
  segundos a décimas) y con las mismas citas comprobadas.

### Cambiado

- Las citas se buscan en todos los trozos de los pliegos, no solo en los 30 que mejor casan con sus palabras:
  alguna cita que antes salía «no localizada» puede salir ahora «comprobada» (nunca al revés).
- Si una cita aparece en varios sitios, su documento y su página son los de la primera aparición en orden de
  lectura, no los del trozo que mejor casaba. Una propuesta de bloqueo de Hermes que cita otra página donde la frase
  también está se acepta con esa página.

### Para actualizar

- Basta cambiar la versión y desplegar: no cambian las skills ni las herramientas del MCP (no hace falta
  reiniciar Hermes).

## [0.1.2] - 2026-11-03

### Corregido

- **Hermes se quedaba sin las herramientas de la plataforma en Dokploy** (despliegue aislado): el panel pasa Hermes a
  una red sin el alias `hermes-monitor` y el perfil no resolvía la URL del MCP. Los perfiles usan ahora
  `http://monitor:3110/mcp`, el nombre del servicio, y `hermes-init` cambia la URL vieja en cada arranque, sin tocar
  ninguna otra.
- **Un trabajo que esperaba una herramienta no se volvía a ejecutar**: al relanzarlo con la misma clave, Hermes
  devolvía el run que dijo no tenerla. Ahora sale con clave nueva.
- **«Cribar ahora» no sacaba de la espera a la criba** que esperaba una herramienta; ahora la relanza y quita los
  avisos de la criba, que vuelven si falla otra vez (el de «más del 20 % de lotes fallidos» cuenta desde el último
  «Cribar ahora»).

### Cambiado

- Los trabajos que esperan una herramienta **salen solos** en cuanto el perfil de Hermes vuelve a cargar la lista
  (al reiniciarlo), sin esperar 24 h ni pedirlos a mano: las actas de expedientes ajenos no tienen botón.
- Si el perfil sí usó el MCP durante el run, un «la herramienta no está disponible» es un error del modelo (la llamó
  mal) y cuenta como un fallo normal, en vez de parar el tipo entero 24 h. La espera guarda lo que respondió Hermes.
- El aviso de **perfiles de contratante sin novedades** sale a las 24 h, no a las 6 h: la PLACSP tiene parones de una
  tarde a la mañana siguiente que no son una caída.

### Para actualizar

- Con Dokploy en despliegue aislado, basta desplegar: `hermes-init` corrige la URL del MCP al arrancar. Después,
  reinicia Hermes con la cola quieta para que cargue las herramientas.

## [0.1.1] - 2026-11-03

### Cambiado

- **`install.sh` reinicia Hermes tras actualizar** cuando la versión nueva cambia sus herramientas: espera a que no
  haya runs de IA en marcha (hasta 15 minutos, `REINICIO_ESPERA_MIN`) y, si no se quedan quietos, avisa sin cortar
  nada. Ya no hace falta reiniciarlo a mano después de `install.sh --actualizar`.
- `reinicioHermes.js`, dentro del monitor, dice qué perfiles de Hermes tienen herramientas viejas y cuántos runs
  cortaría un reinicio.
- El aviso «falta una herramienta en Hermes» nombra la herramienta y ya no repite el mismo consejo dos veces.
- Dependencias al día: imagen base `node:26.13.0-bookworm-slim`, dependencias menores del server y la web, y las
  actions `checkout` 7, `setup-qemu-action` 4, `metadata-action` 6 y `attest-build-provenance` 4.

### Corregido

- Tras actualizar, la comprobación final del instalador (`hermes mcp test`) daba por cargada la lista nueva de
  herramientas aunque Hermes siguiera con la vieja: los trabajos dejaban de esperar y fallaban por falta de
  herramienta. Ahora no se hace mientras el reinicio esté pendiente.

## [0.1.0] - 2026-10-28

Primera versión pública, con licencia AGPL-3.0-or-later. Es una versión temprana: funciona, pero aún tiene detalles por pulir antes de una 1.0.

### Añadido

- **Radar de licitaciones** sobre la Plataforma de Contratación del Sector Público: sincronización cada 15 minutos,
  prefiltro por CPV, palabras, importe, tipo y región, histórico de adjudicaciones y precios.
- **Criba y fichas con IA** en Hermes Agent, con tres perfiles (`licitaciones`, `oferta-licitaciones` y
  `critico-licitaciones`), cola de trabajos, métricas por modelo y avisos cuando la IA falla.
- **Oferta**: guion, memoria técnica con dossier, estrategia, redacción entera, crítico ciego y rondas,
  anexos, DEUC, compromisos con coste y unas comprobaciones que dicen qué falta antes de presentar.
- **Pipeline** de ofertas en curso, **Mercado** (competidores, organismos, vencimientos), **Aprendizaje** y **Equipo**.
- **Biblioteca de Conocimiento** en disco o sincronizada con Google Drive, con índice de texto y vectores, OCR de
  pliegos escaneados y lectura de `.doc` con LibreOffice.
- **Usuarios y roles** (admin, editor y lector), avisos por correo, calendario de plazos (ICS) y API de lectura para BI.
- **Configuración de la empresa** desde la web, sin tocar el código: marca (nombre, colores y logo en
  Ajustes › Marca), perfil, zona horaria y escala de los rankings.
- **Instalación desde fuera**: imágenes multi-arquitectura en GHCR, `docker-compose.yml` autónomo con override de
  Caddy para HTTPS, `install.sh` idempotente que crea los perfiles de Hermes, y plantillas para Dokploy, Coolify y
  Easypanel.
- **Primeros pasos** en el Pipeline vacío: perfil de la empresa, filtros, IA y Drive (opcional).

[0.1.4]: https://github.com/datagrowth/sobre-abierto/releases/tag/v0.1.4
[0.1.3]: https://github.com/datagrowth/sobre-abierto/releases/tag/v0.1.3
[0.1.2]: https://github.com/datagrowth/sobre-abierto/releases/tag/v0.1.2
[0.1.1]: https://github.com/datagrowth/sobre-abierto/releases/tag/v0.1.1
[0.1.0]: https://github.com/datagrowth/sobre-abierto/releases/tag/v0.1.0
