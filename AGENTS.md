# Instrucciones para agentes de IA

## Limpieza de ramas (obligatorio para agentes de IA)
- Cuando tus cambios ya estén incorporados en `develop` (merge o push completado y checks en verde), elimina la rama que tú creaste, tanto en remoto (`git push origin --delete <rama>`) como en local.
- Antes de borrarla confirma que está totalmente contenida en develop (`git branch -r --merged origin/develop` o `git merge-base --is-ancestor <rama> origin/develop`).
- Solo borra ramas que creaste tú para esa tarea. Nunca borres `main`, `develop`, ramas `saul_*` ni ramas de otras personas.
- Si una rama tiene cambios que no están en develop, no la borres: avisa a Saul.
- Si la rama la abrió otra persona para que tú trabajes (por ejemplo ramas por ticket que abre el coordinador), bórrala solo cuando el ticket esté incorporado a develop.
