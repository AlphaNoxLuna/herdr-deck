# Deck

[English](README.md) · [中文](README.zh-CN.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · [Français](README.fr.md) · [Deutsch](README.de.md) · **Español** · [Русский](README.ru.md)

Deck es un diseño de tres columnas para la aplicación [Herdr](https://herdr.dev), pensado para ejecutar muchos agentes de programación a la vez. Espacios y agentes a la izquierda, los terminales de la pestaña en el centro y los paneles Archivos / Git / Agente a la derecha.

<p align="center">
  <img src="docs/media/demo.gif" alt="Un recorrido por Deck: agentes por estado, el tablero de agentes, una conversación de Claude Code continuada en Codex, un navegador que se ejecuta en una máquina remota, el historial de Git y los colores de acento" width="100%">
</p>

## Destacados

### Continúa el trabajo de un agente en otro

Pasa una conversación en curso a otro agente, por ejemplo de Claude Code a Codex, y deja que siga donde se detuvo el primero.

- Deck lee la conversación del registro de sesión del agente: tus prompts, sus respuestas, los archivos que editó, los comandos que ejecutó y una llamada que aún espera tu aprobación.
- Elige los elementos más recientes que caben en un presupuesto de 16k tokens. Puedes desmarcar cualquiera de ellos. Los elementos más antiguos se quedan en el registro, y el nuevo agente recibe la ruta del registro, así que puede leerlos cuando los necesite.
- El historial se marca como contexto, no como instrucciones. El primer mensaje lo escribes tú, y puedes previsualizar exactamente lo que recibe el nuevo agente.
- El nuevo agente se inicia en una pestaña junto a la anterior, en la misma carpeta, en la misma máquina y en la misma rama. Opcionalmente, Deck detiene el agente anterior para que dos agentes no editen los mismos archivos a la vez.
- Funciona entre Claude Code, Codex y Antigravity, en cualquier dirección, en esta máquina o en una remota.

Úsalo cuando la ventana de contexto esté casi llena, se acerque un límite u otro modelo encaje mejor con el siguiente paso.

### Un navegador que se ejecuta en la máquina remota

Abre una pestaña de navegador en un espacio de otra máquina, y el navegador se ejecuta **allí**, no en tu equipo.

- La página ve la red de esa máquina: sus servidores de desarrollo en `localhost` y la intranet a la que tiene acceso funcionan igual que en la propia máquina.
- Deck inicia en la máquina remota un Chrome/Chromium headless aislado, con su propio perfil y DevTools vinculado a `127.0.0.1`. Luego abre un túnel `ssh -L` hacia él, así que no se expone ningún puerto.
- La página se transmite a la pestaña como fotogramas. Los clics, el desplazamiento, las teclas y el portapapeles vuelven por la misma conexión. Una barra de IME envía texto en chino y en otros idiomas CJK.
- Admite varias páginas por pestaña, ir atrás y adelante, y abrir la URL en tu navegador local. Si se corta la conexión, se reconecta y conserva las páginas. Al cerrar la pestaña se detienen el navegador y el túnel.
- En un espacio de este equipo, la misma pestaña ejecuta un navegador headless local.

## Características

**Todos los agentes de un vistazo**
- La columna de agentes muestra todos los agentes de todos los espacios, agrupados por estado (Espera / Activo / Terminado / Ocioso) o por máquina. Los subagentes de cada agente aparecen anidados debajo de él.
- Los agentes que esperan una respuesta suben al principio. Haz clic en cualquier agente para saltar a su terminal.
- El tablero de agentes muestra todos los agentes de todos los espacios como tarjetas en cuatro columnas. Queda fijado como pestaña en todos los espacios.

**Panel Agente: contexto, coste y límites**
- Consulta, para el agente enfocado, los tokens, el coste, los aciertos de caché y un medidor de la ventana de contexto con una marca de autocompactación.
- Consulta los límites de 5 horas y semanales de cada cuenta.
- Todo se lee de los propios registros de sesión de los agentes. Los registros se resumen en la máquina donde están, así que los registros remotos nunca viajan completos.
- Funciona con Claude Code, Codex y Antigravity.
- Continuar en otro agente (ver [más arriba](#continúa-el-trabajo-de-un-agente-en-otro)).

**Archivos y Git que siguen al terminal enfocado**
- Archivos: un árbol de la carpeta del terminal enfocado, en esta máquina o en una remota. Previsualiza Markdown, HTML, imágenes y código. Inserta una ruta en el terminal o descarga archivos y carpetas de una máquina remota.
- Git: cambios con diffs unificados o lado a lado, e historial con un grafo de commits. Filtra por primer padre o por la rama actual, abre los detalles de un commit y haz doble clic para hacer checkout.

**Muchas máquinas, una sola ventana**
- Los espacios de otras máquinas aparecen agrupados bajo cada máquina.
- El menú + inicia un terminal, un navegador o cualquier agente instalado en la máquina del espacio. También crea nuevos espacios y worktrees.
- Las entradas de agente se configuran por máquina: comandos, nombres e iconos para los agentes integrados, además de tus propias entradas personalizadas. Puedes copiar entradas de una máquina a otra.
- Una pestaña de navegador se ejecuta en la máquina del espacio (ver [más arriba](#un-navegador-que-se-ejecuta-en-la-máquina-remota)).

**Apariencia e idioma**
- Tema Deck con ocho colores de acento.
- Interfaz en English, 中文, 日本語, 한국어, Français, Deutsch, Español y Русский.

## Requisitos

- [Herdr](https://herdr.dev), abierto al menos una vez (así se crea `~/.config/herdr-app`).
- Solo para la instalación manual: `rsync` y Node.js.
- Opcional: Chrome o Chromium para la pestaña de navegador (también en la máquina remota, si navegas allí). Instala las fuentes JetBrains Mono y Geist para obtener el aspecto previsto.

## Instalación

### Pídeselo a un agente (recomendado)

En Herdr, dale esto a cualquier agente (Claude Code, Codex, …):

```text
Read ~/.config/herdr-app/AGENTS.md, then add this layout: https://github.com/AlphaNoxLuna/herdr-deck/tree/main/herdr
```

El agente sigue los pasos propios de Herdr para diseños compartidos. Lee [`herdr/RECIPE.md`](herdr/RECIPE.md) y los archivos, te dice qué ejecuta el mod y copia el diseño, el tema y los mods en `~/.config/herdr-app`. Combina los atajos de teclado, ejecuta `herdr-app check` y cambia a Deck. Tu propio diseño se queda como estaba, y con `ctrl-shift-l` vuelves a él.

### Manualmente

```sh
git clone https://github.com/AlphaNoxLuna/herdr-deck.git
cd herdr-deck
sh herdr/install.sh
```

El script copia el diseño, los mods y el tema en `~/.config/herdr-app` (o `$HERDR_APP_HOME`). Añade los atajos de Deck a tu `keys.json`, pero solo los que aún no usas.

Después cambia a Deck: pulsa `ctrl-shift-l` para recorrer los diseños, o ejecuta:

```sh
herdr-app do layout.switch --name deck
```

Para actualizar, haz pull y vuelve a ejecutar `sh herdr/install.sh`. Herdr recarga los archivos en vivo.

> El instalador reemplaza `~/.config/herdr-app/mods/deck`, `mods/deck-git` y `mods/deck-browser` con las copias de este repositorio, así que las ediciones locales que hagas allí se pierden al actualizar.

## Atajos de teclado

| Tecla | Acción |
| --- | --- |
| `⌘B` | Mostrar u ocultar la columna de agentes |
| `⌘J` | Mostrar u ocultar el panel derecho |
| `⌘⌥1` / `⌘⌥2` / `⌘⌥3` | Panel Archivos / Git / Agente |

La paleta de comandos tiene una entrada `Deck:` para cada uno de ellos, además de `Deck: Browser`.

## Desinstalación

Cambia a otro diseño (`ctrl-shift-l`) y luego elimina estos archivos de `~/.config/herdr-app`:

- `mods/deck/`, `mods/deck-git/` y `mods/deck-browser/`
- `layouts/deck.json` y `layouts/deck.svg`
- `themes/deck.json`
- la sección `layout:deck` de `keys.json`

## Desarrollo

```
herdr/
  layouts/deck.json   dónde se sitúa cada parte de Deck en la ventana
  mods/deck/          el mod: una vista por parte (main.js la elige según las props del diseño)
  mods/deck/lib/      lógica pura (parsers, formato, recolectores de shell), probada con Node
  themes/deck.json    el tema Deck
  keys.json           atajos que se combinan en el keys.json de Herdr
  tests/              suites de node:test
packages/
  deck-git/           la página Git, un mod propio (mods/deck-git/, su RECIPE.md, tests/)
  deck-browser/       la pestaña de navegador, un mod propio (mods/deck-browser/, su RECIPE.md)
```

```sh
npm run test:herdr                              # ejecutar los tests
sh herdr/install.sh                             # instalar tu copia de trabajo
herdr-app check ~/.config/herdr-app/mods/deck   # cargar y renderizar una vez el mod instalado
```

El texto que se muestra en la interfaz pasa por `tr('English text')`, y cada cadena necesita una entrada en cada uno de los diccionarios de idioma de su mod (`lib/zh.js`, `lib/ja.js`, `lib/ko.js`, `lib/fr.js`, `lib/de.js`, `lib/es.js`, `lib/ru.js`). Si falta alguna, falla un test. Consulta [CLAUDE.md](CLAUDE.md) para ver la arquitectura y las reglas que deben seguir los mods.

## Seguridad

Para informar de un problema de seguridad, consulta [SECURITY.md](SECURITY.md). Por favor, no abras un issue público para ello.

## Licencia

MIT. Consulta [LICENSE](LICENSE).
