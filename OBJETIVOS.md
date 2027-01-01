# Objetivos - Neptuno (rama experimento-ia)

Este archivo contiene la lista maestra de objetivos.  
La IA debe leerlo al inicio de cada sesión y usarlo como guía principal.

---

## Instrucciones para la IA

- Trabaja **solo** en la rama `experimento-ia`.
- Stack permitido: **HTML, CSS y JavaScript vanilla** (sin frameworks, sin React, Vue, etc.).
- Puedes crear nuevos archivos (`.html`, `.css`, `.js`, `.md`, etc.) siempre que se mantengan dentro del stack y de la arquitectura actual del proyecto.
- No toques la rama `main`.
- Al terminar la sesión, actualiza el archivo `REPORTE.md` con el estado real del trabajo.
- Lee siempre este archivo + el último `REPORTE.md` antes de empezar a programar.
- Prefiere avances pequeños, sólidos y que no rompan lo existente.
- Si un objetivo es demasiado grande para una sesión, divídelo y deja claro en el reporte qué quedó pendiente.

---

## Objetivos actuales – Tritón (suite de aprendizaje)

### Fase 1 – Gráficos interactivos básicos (prioridad alta)
- [x] 1. Hacer que el gráfico 2D actual sea interactivo (zoom + pan con mouse/dedo). (parcial: zoom/pan/reset básicos)
- [x] 2. Permitir colocar y arrastrar puntos en el plano cartesiano. (parcial: arrastre + colocación + persistencia básica en redraw)
- [ ] 3. Permitir trazar segmentos/líneas entre puntos de forma interactiva.
- [ ] 4. Añadir controles básicos (mostrar/ocultar ejes, cuadrícula y leyenda).

### Fase 2 – Ejercicios sobre el gráfico
- [ ] 5. Crear ejercicios donde el estudiante deba colocar un punto en una posición específica.
- [ ] 6. Crear ejercicios donde deba trazar una recta o segmento.
- [ ] 7. Crear ejercicios de “ajustar la pendiente / intercepto” arrastrando.

### Fase 3 – Escritura a mano de operaciones
- [ ] 8. Permitir escribir a mano (mouse o dedo) las operaciones matemáticas.
- [ ] 9. Cuando se termine una línea, convertirla en texto limpio y ordenado, y colocarla en una esquina.
- [ ] 10. Permitir seguir escribiendo la siguiente línea a mano (flujo de cuaderno digital).

### Fase 4 – Experiencia móvil
- [ ] 11. En teléfono, permitir deslizar (swipe) entre Ruta ↔ Chat ↔ Pizarrón.
- [ ] 12. Asegurar que los gráficos y la escritura a mano se sientan bien en pantalla táctil.

### Fase 5 – 3D y robustez
- [ ] 13. Mejorar la visualización 3D (rotación básica con el mouse/dedo).
- [ ] 14. Hacer el sistema de gráficos más robusto (que no se rompa con datos raros de la IA).
- [ ] 15. Que la IA sepa cuándo conviene usar un gráfico interactivo en las lecciones.

---

## Estado de avance

### En progreso
- 1. Gráficos interactivos básicos (zoom + pan implementado, pulir pendiente)
- 2. Colocar y arrastrar puntos (básico + persistencia en redraw implementada)

### Completados
- (ninguno todavía)

---

## Notas generales

- Prioriza siempre la claridad y el funcionamiento.
- Prefiere cambios pequeños y bien documentados antes que cambios grandes y confusos.
- Documenta en el reporte cualquier decisión de diseño importante.
- No intentes terminar una fase completa en una sola sesión. Avanza de forma incremental.
