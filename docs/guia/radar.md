# Radar de licitaciones

El radar trae las licitaciones a la plataforma: descarga la PLACSP, pasa un prefiltro amplio y deja que Hermes cribe
lo que queda. Aquí están también las reglas de los lotes, el idioma, la auditoría de cobertura y el histórico.

El radar vigila las licitaciones de la Plataforma de Contratación del Sector Público: las del Estado y
organismos adheridos y las de comunidades autónomas y entidades locales (plataformas agregadas). Lo que recoge se
trabaja en el **Pipeline**, **Oportunidades** y **Mercado**; **Presentadas**, lo presentado y su resultado, es una
vista del Pipeline.

- Cada 15 minutos baja lo nuevo, guarda los datos de cada licitación (órgano, importes,
  CPV, plazo, criterios con pesos, requisitos, lotes, pliegos y adjudicaciones con
  adjudicatario, importe y baja) y pasa un **prefiltro** amplio que se configura en
  **Licitaciones › Ajustes › Filtros** (CPV o palabras clave, importe por lote o del contrato, tipo de contrato,
  territorio: un desplegable para marcar las comunidades autónomas que interesan; ninguna = toda España). Al guardar los filtros se aplican también a lo que espera en «Sin cribar»:
  lo que ya no pasa sale y, si se vuelve a admitir, entra de nuevo.

## Fuentes además de la PLACSP

La PLACSP es la fuente principal y está siempre activa. Las demás se activan en la configuración de la instalación
([variables de entorno](../referencia/variables-de-entorno.md)) y siguen trayendo licitaciones aunque ella se pare. El
mismo expediente se ve una sola vez, con los datos de todas.

**Portal de contratación de la Comunidad de Madrid.** La PLACSP recoge lo que publica una vez al día; leído directamente
llega a los pocos minutos y sigue llegando aunque la PLACSP se pare.

- La primera vez lee todo lo que ofrece el portal, unas dos semanas; después, cada 15 minutos, lo nuevo.
- Trae los datos, los lotes, los pliegos y las adjudicaciones. No trae el presupuesto con IVA, los criterios ni el NIF del
  órgano: si la PLACSP los tiene, se completan al llegar su copia.
- Manda lo que dice el portal. Si lleva 12 horas sin poder leerse, o 72 sin publicar nada, manda la copia de la PLACSP
  en lo que haya cambiado después, y vuelve a mandar el portal cuando se recupera.
- Si la instalación está parada más de dos semanas, el portal ya no ofrece lo anterior. **Cobertura confirmada**, en
  Ajustes › Fuentes y filtros, empieza entonces en lo primero que se pudo volver a leer.

En **Ajustes › Fuentes y filtros**, la tarjeta del portal cuenta lo visto por primera vez en los últimos 30 días: cuántas
están ya en la PLACSP, cuántas son recientes y aún puede recogerlas, cuántas llevan más de dos días solo aquí y con
cuánto adelanto llegaron las demás. Debajo salen las que siguen en plazo y no están en la PLACSP. Vale también en modo
`comparar`, para decidir si compensa activar la fuente.

Los datos son de la Comunidad de Madrid
([datos abiertos](https://contratos-publicos.comunidad.madrid/perfil-contratante/datos-abiertos)). La ficha de cada
licitación cita el portal y la fecha de sus datos.

**Plataforma de contratación pública de la Generalitat de Catalunya.** La publican sus datos abiertos una vez al día, así
que no llega antes que por la PLACSP: sirve para no perder lo que ella no recoge.

- La primera vez lee lo publicado en los últimos 45 días y todo lo que sigue en plazo; después, cada día, lo publicado
  desde la carga anterior y otra vez todo lo que sigue en plazo, por si se ha ampliado.
- Trae los datos, los lotes con su presupuesto y sus CPV, y las adjudicaciones.
- Los pliegos, los criterios con sus pesos, la solvencia, la clasificación empresarial y las garantías se leen aparte,
  en el detalle que publica la plataforma, solo de las oportunidades en plazo. Se piden de noche, entre las 18:00 y las
  07:00, que es el horario que admite: hasta entonces la licitación espera con el enlace a su ficha, y no se descarta por
  no tener pliegos. Si se publica una rectificación, se leen otra vez. No se guardan los contactos ni el NIF del órgano.
- El título está en la lengua en que lo publica el órgano, casi siempre catalán. Si el detalle o la PLACSP lo dan en
  castellano, vale ese.
- Un contrato por lotes está en plazo mientras lo esté alguno de sus lotes.
- Si la fuente lleva 12 horas sin poder leerse, o 80 sin una carga nueva, manda la copia de la PLACSP en lo que haya
  cambiado después.

Su tarjeta en **Ajustes › Fuentes y filtros** es como la de Madrid, y dice además a cuántas oportunidades les faltan los
pliegos y los criterios. Los datos son de la Generalitat de Catalunya
([contratación pública en Cataluña](https://analisi.transparenciacatalunya.cat/d/ybgg-dgi6)). La ficha de cada licitación
cita la plataforma y la fecha de sus datos.

**Contratación pública en Euskadi.** La publica el Gobierno Vasco para todas las administraciones vascas. Sirve para no
perder lo que la PLACSP no recoge y para ver los plazos ampliados y los anexos, que ella no da.

- Cada 3 horas se pide todo lo que está abierto. La lista oficial enseña cada publicación uno o dos días después, así que
  no siempre llega antes que por la PLACSP.
- De cada licitación nueva, o que ha cambiado, se lee su ficha pública: los CPV, los lotes, la hora del plazo, los pliegos
  con sus anexos y aclaraciones, los criterios con sus pesos y la garantía. La primera vez son varios cientos, una por
  segundo: tarda unos minutos y, si se corta, sigue en la vuelta siguiente. No se guardan los contactos ni el NIF del
  órgano.
- Si una ficha no se puede leer, la licitación entra igualmente con lo que da la lista: título, órgano, presupuesto y día
  de fin de plazo. Se vuelve a intentar hasta cinco veces, y otra vez si cambia.
- De una licitación que ya estaba en la plataforma se sigue leyendo cómo acaba: la adjudicación, si queda desierta o si se
  desiste. No se traen los contratos menores ya adjudicados ni las adjudicaciones de lo que no se seguía: esas llegan por
  la PLACSP.
- Si la fuente lleva 12 horas sin poder leerse, o cinco días sin una publicación nueva, manda la copia de la PLACSP en lo
  que haya cambiado después.

Su tarjeta en **Ajustes › Fuentes y filtros** es como la de Madrid, y dice además cuántas fichas quedan por leer. Los datos
son del Gobierno Vasco ([Open Data Euskadi](https://opendata.euskadi.eus/api-procurements)). La ficha de cada licitación
cita la plataforma y la fecha de sus datos.

**Boletín Oficial del Estado (BOE).** Anuncia licitaciones del Estado y de sus entidades. No están las de
comunidades y ayuntamientos ni los procedimientos que la ley permite publicar solo en el perfil del contratante, como el
abierto simplificado: complementa a la PLACSP, no la sustituye.

- La primera vez lee los últimos 45 días; después, cada 3 horas, lo nuevo y los últimos días otra vez.
- De cada anuncio salen el órgano, el objeto, el expediente, los CPV, el lugar, el valor estimado y el plazo. No trae
  presupuesto, lotes ni pliegos: llegan solos cuando la PLACSP publica el expediente. Mientras tanto la licitación
  espera en Nuevas, con el enlace a su ficha, y no se descarta por no tener pliegos.
- Si el BOE anuncia un plazo más largo que el conocido, se aplica. Nunca acorta uno.
- Las correcciones de errores y los anuncios que no enlazan a su ficha o cuyo plazo no se entiende no crean
  licitaciones: quedan por revisar.

En **Ajustes › Fuentes y filtros › Lo que anuncia el BOE** se ve, de los últimos 30 días, cuántos anuncios están ya en la
PLACSP, cuántos solo en el BOE y cuántos hay que comprobar porque la PLACSP tiene otra licitación del mismo órgano y
expediente con distinto enlace (no se juntan solas). Debajo, los anuncios por revisar, de cualquier fecha, con su
enlace al boletín; **Dar por revisado** los quita de la lista y no crea ninguna licitación. La cuenta sale también en modo
`comparar`, para decidir si compensa activar la fuente. En la ficha de cada licitación, el bloque **Datos** dice si la
ha anunciado el BOE, solo o además de la PLACSP.

Los datos son de la Agencia Estatal Boletín Oficial del Estado ([aviso legal](https://www.boe.es/informacion/aviso_legal/index.php)),
adaptados por Sobre Abierto. Solo es oficial el texto publicado en [boe.es](https://www.boe.es).

## Lotes

Una licitación de 1 M€ puede tener un lote de 100.000 € al que se puede ir
solo. La PLACSP publica (solo en perfiles; las plataformas agregadas no) si se puede
presentar **a un solo lote**, **a uno o varios** o **a todos**, y el máximo de lotes por
oferta y adjudicables. Si se puede ir a lotes sueltos (o la regla no se publica), el
prefiltro deja pasar la licitación cuando **algún lote** cae en el rango de importe y
encaja por su CPV (o el del contrato) o por palabra clave, y el motivo dice qué lotes y
con qué importe; sin regla publicada añade «presentación por lotes sin confirmar». Un
lote sin importe publicado vale como mucho el total (si el total no llega al mínimo, no
pasa). Si ningún lote suelto encaja pero se puede ir a todos (uno o varios, o sin
regla), se mira el total. Si hay que ir a todos, cuenta el total. Al arrancar, la
ingesta pasa este prefiltro a lo ya guardado (candidatas sin lotes del prefiltro y
licitaciones abiertas que se rechazaron por el total).
El rango de importe vale también para lo ya cribado: lo que pasó sin importe publicado
(las agregadas a veces lo publican después) o antes de bajar el máximo pasa solo a
**Descartadas** si sus lotes de interés (o el contrato) quedan fuera; lo cambiado a mano no.

- Lo que pasa el prefiltro lo **criba Hermes** (perfil `licitaciones`) dos veces al día
  o al pulsar **Cribar ahora**, comparándolo con el perfil de la empresa
  (`Conocimiento/Empresa/perfil-licitaciones.md`): interesa, revisar o descartar, con
  motivo y confianza (interesa y revisar entran igual en **Nuevas**; el veredicto se ve en la fila) y, en licitaciones con lotes, los **lotes de interés** con el motivo
  de cada uno (se comprueba que existan, que no pasen del máximo, uno solo si la regla es
  «a un solo lote» y ninguno suelto si hay que ir a todos). Hermes recibe los criterios del
  contrato y los de los lotes que encajan en el prefiltro (todos si no encaja ninguno), hasta 10 en total y cada uno
  con su lote. Cada candidata lleva el
  **nivel de indicios** de licitación con nombre (ver **Antecedentes**), el adjudicatario
  anterior y los indicios principales: con nivel alto Hermes lo dice en el motivo y baja
  la confianza, sin descartar solo por eso. Las **formaciones** (cursos, planes de
  formación, capacitación, CPV 80…) solo interesan si son de las **áreas de formación** del perfil de la empresa
  (Ajustes › Empresa; sin áreas, como en una instalación nueva, se juzgan como
  cualquier otro contrato): Hermes descarta las de otra materia («Formación fuera de nuestras áreas: …») y
  deja en revisar las que el título no aclara; al leer el pliego, la ficha de una formación
  de otra materia es «No go» y la pasa sola a Descartadas. Sin Hermes configurado, las candidatas esperan.
  Si Hermes no pudo leer el perfil de licitaciones, la criba no se acepta y las candidatas
  se vuelven a cribar. Si el perfil no está (o está vacío), ni se le pide: las candidatas
  esperan en **Sin cribar**, todas las vistas de Licitaciones avisan de que falta,
  **Programado** da la criba por parada y **Cribar ahora** lo dice en vez de enviarla.
  **Cribar ahora** también vuelve a lanzar los lotes que esperaban una herramienta de Hermes y
  quita los avisos de la criba (el de herramienta y el de «más del 20 % de lotes fallidos»):
  si la criba vuelve a fallar, el aviso vuelve a salir.

## Idioma

La PLACSP no publica el idioma de las plataformas autonómicas (y en el resto
pone siempre «es»), así que el código lo deduce del título: catalán o valenciano,
euskera, gallego o español. Las que no están en español llevan la marca «en catalán»,
«en euskera» o «en gallego» en la lista y en la ficha. En **Licitaciones › Ajustes ›
Filtros** se pueden descartar directamente las escritas en alguna de esas lenguas: no
entran y las que ya estaban en Nuevas pasan solas a Descartadas. Los
**idiomas del equipo** van en el perfil de la empresa: Hermes descarta en la criba lo
que exige una lengua que el equipo no habla y, al leer los pliegos, anota el requisito
de tipo **idioma** (perfil lingüístico, atención en catalán…); si es excluyente y no
lo cumplimos, la oportunidad pasa sola a Descartadas. Los avisos de lo
que impide que llegue trabajo (ingesta apagada o con error, Hermes sin conectar o
frenado) salen en todas las vistas, plegados en una línea. Cada fuente de la PLACSP se
vigila por separado y a su ritmo: si **perfiles de contratante** lleva más de 24 h sin
entradas nuevas, o **plataformas agregadas** (que publica un lote de madrugada) más de
30 h, el aviso identifica la fuente y la última novedad observada. La actividad de
otra fuente no permite determinar la causa.

En **Ajustes › Fuentes y filtros**, cada fuente muestra la última consulta correcta,
la novedad más reciente y la fecha hasta la que se han comprobado las páginas sin saltos.
La cobertura común llega hasta la menor de las fechas confirmadas. Si los intervalos
no coinciden en ningún tramo o falta la primera carga de alguna fuente, aún no hay
cobertura común. Las referencias anteriores a la
actualización se muestran por separado porque pueden contener huecos.

Durante una recuperación pueden aparecer licitaciones recientes mientras falta parte
del intervalo indicado. Consulta el último avance, las páginas procesadas, las entradas
rechazadas y las licitaciones pendientes de prefiltro. Si al terminar la vuelta sigue
habiendo trabajo pendiente, el Radar muestra **prefiltro pendiente** y la ingesta lo
reintenta en la siguiente vuelta. Si la recuperación se bloquea,
revisa el motivo y comprueba directamente en la fuente las publicaciones del intervalo.

### Recuperar un periodo de interrupción

En **Ajustes > Fuentes y filtros > Recuperación de intervalos** un administrador puede seleccionar una fuente
y dos días UTC (ambos incluidos, máximo 366 días por solicitud). La consulta usa las fechas de actualización
de las versiones y de las retiradas, no la fecha de presentación de ofertas. No borra la base ni reinicia
la marca confirmada. Si el tramo bloqueado tiene fechas conocidas, se registra automáticamente.

La recuperación lee los ZIP oficiales por mes (anuales antes de 2018), sin filtro sectorial, y conserva el
progreso tras un reinicio. Es distinta del histórico de adjudicaciones y no se ejecuta a la vez que él.
Cada ZIP admite hasta 1 GiB; se reservan al menos 512 MiB de espacio libre tras presupuestar una nueva descarga,
y los temporales de recuperación se limitan a 2 GiB. La cola admite hasta 64 intervalos activos; si se satura,
la fuente sigue observando la cabecera sin confirmar el hueco, hasta poder registrarlo. Los archivos que superen
los límites quedan en error para revisar, no se marcan como recuperados.
Un mes puede tardar de media hora a una hora en bajar. Mientras tanto su fila dice cuánto lleva y cuánto pesa («Descargando:
120 MB de 400 MB», o «120 MB descargados» si el servidor no anuncia el tamaño) con la hora del último avance, y se refresca
sola: si esa hora se queda atrás, la descarga está parada. Los contadores de versiones empiezan al terminar de bajar.
Un archivo ausente, incompleto o aún abierto sigue visible con su próximo intento; se recuperan las versiones
disponibles, pero una instantánea del proveedor no demuestra que haya conservado todas las publicaciones
y retiradas. Por eso se muestra **Instantánea recuperada (cobertura no acreditada)**, sin adelantar por
ella la marca confirmada del feed. Si la incidencia continúa, el hueco sigue explícito. Repetir solicita
otra lectura sin duplicar licitaciones ni retirar decisiones previas.

### Días sospechosos

La PLACSP puede perder un tramo sin que la ingesta lo registre como bloqueo. Por eso, una vez al día, la aplicación cuenta las
licitaciones guardadas por día de publicación en los últimos 90 días de cada fuente de la PLACSP y señala los laborables sin
ninguna, o con menos del 25 % de lo normal para ese día de la semana (la mediana). Los festivos nacionales no cuentan, ni los
tres últimos días, que aún pueden estar llegando. **Ajustes > Fuentes y filtros > Días sospechosos** dice de qué fuente y qué
fechas son.

No hay que hacer nada: la aplicación pide sola la recuperación, un tramo por fuente y mes.

- **Mes ya cerrado**: se lee su archivo entero. Si después sigue sin haber nada, el día se da por revisado y deja de salir; un
  festivo autonómico o un parón de la PLACSP acaban así.
- **Mes en curso**: se lee lo que haya publicado y, si aún falta algún día, se vuelve a leer pasada una semana. El día sigue a
  la vista hasta que aparece o hasta que el mes cierra y se lee entero.

Además, **cada mes se relee una vez al cerrar**, tres días después de acabar, aunque no tenga días sospechosos: unas horas sin
leer no se notan en la cuenta. Al empezar a usarlo se releen los meses cerrados de los últimos 90 días, así que en una
instalación nueva es normal ver muchos días sospechosos hasta que terminan. La relectura va detrás de las demás recuperaciones
y delante del histórico, no retrasa la ingesta normal y deja siempre sitio en la cola para un bloqueo o para lo que pida una
persona. Como cualquier recuperación, no acredita cobertura completa.

Si el archivo de un mes falla, la aplicación lo intenta diez veces, unos tres días, y lo deja en error. Si lo lee entero pero
trae alguna entrada no válida, guarda lo demás y no lo vuelve a bajar. En los dos casos se puede pedir otra vez con **Repetir**,
con esa fuente y esas fechas.

Las fuentes tienen sus propias vueltas y reintentos; una conexión lenta no obliga a esperar a la otra.
La acción de sincronizar durante una vuelta deja una solicitud pendiente, respetando los plazos de reintento.
Las semanas de publicación afectadas se vuelven a contar en la auditoría al cerrarse, incluso si son antiguas.

La lista va ordenada por
plazo con lo que sigue abierto primero y lo vencido al final. Una fila abre la ficha en su
propia página (ver **Ficha de la licitación**). La ficha lleva arriba, fija al
desplazarse y compacta, la decisión en una fila: estado, semáforo de requisitos, opinión
de Hermes y plazo, con el **siguiente paso** como botón principal a la derecha (seguir, generar la
ficha, preparar la oferta, registrar la presentación, anotar el resultado o recuperar
una descartada), con **Descartar…**, que pide el motivo (lo ve Hermes para afinar la
criba). Debajo, por pestañas: **Requisitos** (la ficha
go/no-go, con los requisitos en cinco apartados siempre a la vista: **Solvencia económica**
—con el seguro—, **Solvencia técnica** —con la experiencia y la clasificación—,
**Certificaciones** —con las habilitaciones—, **Perfiles** y **Otros requisitos**; un apartado vacío dice si el pliego no lo pide o no se encontró. Si una
solvencia tiene otra norma para las **empresas de nueva creación** (menos de cinco años, art.
90.4 LCSP) y la empresa lo es según su fecha de constitución, la fila enseña directamente esa
norma, con su página, y la regla general debajo en pequeño), **Resumen** (datos, lotes con su regla de presentación y
lo que eligió la criba, una sola lista de criterios —los de la ficha o, sin
ella, los de la PLACSP, cada uno con su lote si lo tiene— con, debajo, los topes que fija el guion de la oferta para los criterios
automáticos y el **precio máximo por lote** que trae el guion («Lote 2: máx. 115,50 € por
alumno» o, si no consta, «Lote 2: no consta el máximo por alumno (presupuesto del lote
6.352,50 €)»; un «precio máximo 0» escrito en un criterio se lee «precio máximo: no consta (ver
por lote)»), y la decisión del equipo: triaje y notas; «De qué va» se lee entero, sin cortes, y
«Por qué pasó el prefiltro» va plegado), **Mercado** (antecedentes, precios,
adjudicaciones parecidas y las de esta licitación). La oferta se prepara en **Oferta** y
**Revisión**; en una descartada, la Oferta dice «Descartada: no hay nada que preparar. Para
retomarla, «Recuperar» en la cabecera.».
Los botones **Drive: pliegos** y **Drive: oferta** (la carpeta de Salidas con la memoria y los anexos)
están en la cabecera de la ficha, visibles en todas las pestañas, y abren la carpeta en Drive
(el de pliegos si hay pliegos descargados; el de la oferta desde que se prepara la oferta); si aún no
existe allí, lo dicen. El paso de firma conserva el suyo. A mano solo se fija el triaje (nueva, en preparación o
descartada); presentada, ganada y perdida salen de la propuesta
registrada y de su resultado, así que no pueden contradecirse.

## Auditoría de cobertura

**Auditoría de cobertura**: cada lunes cuenta, por comunidad
autónoma (NUTS 2 del lugar de ejecución), las licitaciones de nuestro sector que trajo la
PLACSP la semana que cerró, por separado la agregada (plataformas autonómicas y entidades
locales) y los perfiles, y repasa las tres anteriores. La cifra de cada plataforma
autonómica se apunta a mano por semana (`PUT /api/licitaciones/cobertura/autonomica`, con
de dónde sale) y el informe (`GET /api/licitaciones/cobertura`, MCP `licitaciones_cobertura`)
dice qué le falta a la agregada: con más de un 5 %, «añadir fuente». Se ve y se apunta en
**Ajustes › Fuentes y filtros**. Solo informa: sirve para decidir si se
añade alguna fuente directa.

## Histórico

**Histórico** (en **Estado**): carga años de la PLACSP (por defecto desde 2018; ZIP
por mes desde 2018 y anual antes; del año en curso, los meses ya cerrados, porque el
mes en curso lo trae el feed) de las dos fuentes, sin frenar el radar. Guarda solo
lo del sector (CPV de los filtros o del perfil de la empresa, o palabras clave) salvo
que se configure guardarlo todo. Muestra el progreso por fuente y año; si se corta,
sigue donde iba. Un año con error se reintenta al volver a pedirlo, por el mes en que
falló; uno hecho se reabre solo si han salido meses nuevos (sigue por ellos) o con
«Volver a cargar» (de cero). Lo cerrado del histórico no entra en el prefiltro; lo que
sigue abierto y en plazo, sí, igual que lo del feed.

- Los pliegos de lo que interesa se bajan solos a
  `Conocimiento/Licitaciones/Radar/<año>/<expediente> (<id>)/` (con un `datos.json`): llegan a
  Drive y se pueden buscar en la Biblioteca. Nunca se pisa un archivo existente. Se bajan
  de la PLACSP y de las plataformas autonómicas que sirven el PDF directamente (País Vasco,
  Cataluña y Comunidad de Madrid); los que se publican después de la criba también entran.
  Una nueva sin ningún pliego que bajar (la plataforma no los publica en sus datos
  abiertos o están en una de la que no se bajan) **se descarta sola** con ese motivo, salvo
  que alguien la haya movido a mano; si después la plataforma los publica y sigue en plazo,
  **vuelve sola a Nuevas** y sale como novedad (cuenta desde que vuelve). Si los pliegos
  existen pero la descarga da error en su servidor y no queda ninguno por bajar, pasa a
  **Errores** con el motivo y **Reintentar**; si no, hay que abrirlos desde su página.
