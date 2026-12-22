import os,sys,json,tempfile,subprocess,time,ctypes,ctypes.util
from pathlib import Path
import gi
gi.require_version('Atspi','2.0')
from gi.repository import Atspi
root=Path.cwd()
executable=(Path(sys.argv[1]) if len(sys.argv)>1 else root/'src-tauri/target/debug/gitjournal-desktop').resolve()
with tempfile.TemporaryDirectory(prefix='gitjournal-gui-') as tmp:
 d=Path(tmp);repo=d/"repo é & '";repo.mkdir()
 def git(*args,env=None):return subprocess.check_output(['git','-C',str(repo),*args],stderr=subprocess.PIPE,env=env)
 git('init','-q','-b','main')
 git('remote','add','origin','https://github.com/example/gui-fixture.git')
 git('-c','core.hooksPath='+str(repo),'-c','commit.gpgsign=false','-c','user.name=Test','-c','user.email=test@example.invalid','commit','--allow-empty','-m','Tâche vérifiée [30m done] [[T]]\nDescription <script>data</script>\nDeuxième ligne',
     env={**os.environ,'GIT_AUTHOR_DATE':'2024-01-15T12:00:00Z','GIT_COMMITTER_DATE':'2024-01-15T12:00:00Z'})
 p={'projectName':'Essai Fedora','me':'Test','journalStartDate':None,'exceptions':[],'columns':[{'label':'Date','source':'date','format':'date','field':'date'},{'label':'Tâche','source':'name','field':'name'},{'label':'Description','source':'description','field':'description'},{'label':'Durée','source':'duration','format':'duration','field':'duration'},{'label':'Statut','source':'status','field':'status'}]}
 project=repo/'Équipe test.v2.gitj';project.write_text(json.dumps(p))
 env={**os.environ,'XDG_CONFIG_HOME':str(d/'config'),'XDG_DATA_HOME':str(d/'data'),'GDK_BACKEND':'x11','GTK_MODULES':'gail:atk-bridge'}
 proc=subprocess.Popen([str(executable),project.as_uri()],env=env,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
 def app():
  desktop=Atspi.get_desktop(0)
  for i in range(desktop.get_child_count()):
   child=desktop.get_child_at_index(i)
   try:
    if child.get_process_id()==proc.pid:return child
   except Exception:pass
 def walk(n,depth=0):
  if n is None:return
  yield n
  if depth<18:
   for i in range(n.get_child_count()):
    try:yield from walk(n.get_child_at_index(i),depth+1)
    except Exception:pass
 def wait_for(check, description='Résultat attendu absent'):
  deadline=time.time()+10
  while time.time()<deadline:
   value=check()
   if value:return value
   time.sleep(.15)
  raise AssertionError(description)
 def window_id():
  return next((line.split()[0] for line in subprocess.check_output(['wmctrl','-lp'],text=True).splitlines()
               if len(line.split())>2 and line.split()[2]==str(proc.pid)),None)
 try:
  deadline=time.time()+30
  while time.time()<deadline:
   if proc.poll() is not None:
    raise RuntimeError(f'RGitJournal s’est arrêté au démarrage (code {proc.returncode}).\n{proc.stderr.read().strip()}')
   a=app()
   names=[n.get_name() for n in walk(a)]
   if any('Essai Fedora' in name for name in names) and '+ Ajouter une entrée' in names:break
   time.sleep(.3)
  else:raise RuntimeError('Interface non trouvée : '+repr(names))
  print('Journal Git rendu dans la webview Tauri.')
  assert any(name.startswith('RGitJournal') for name in names)
  assert any(n.get_role_name()=='button' and n.get_name()=='Commit local — push non confirmé' for n in walk(a))
  assert not any(n.get_role_name()=='link' and n.get_name()=='Voir le commit sur GitHub' for n in walk(a))
  bar=next(n for n in walk(a) if n.get_role_name()=='menu bar')
  assert [bar.get_child_at_index(i).get_name() for i in range(bar.get_child_count())]==[
   'Fichier','Édition','Affichage','Configuration']
  assert not any(n.get_name()=='Afficher les actions' for n in walk(a))
  def menu(*path):
   root=next(n for n in walk(app()) if n.get_role_name()=='menu bar')
   for label in path:
    root=next(root.get_child_at_index(i) for i in range(root.get_child_count())
              if root.get_child_at_index(i).get_name()==label)
    assert root.get_action_iface().do_action(0),label
    time.sleep(.25)
  print('Ordre de la barre native vérifié.')
  for n in walk(a):
   if n.get_name()=='+ Ajouter une entrée':n.get_action_iface().do_action(0);break
  time.sleep(.4)
  def find(role,name):
   return next((n for n in walk(app()) if n.get_role_name()==role and n.get_name()==name),None)
  def click(name):
   target=wait_for(lambda:find('button',name));assert target.get_action_iface().do_action(0);time.sleep(.25)
  def accessible_label(n):
   try:return n.get_name() or (Atspi.Text.get_text(n,0,-1) if n.get_text_iface() else '')
   except Exception:return ''
  def entry_row(n):
   row=n.get_parent()
   while row and row.get_role_name() not in ['table row','row','table']:
    row=row.get_parent()
   return row if row and row.get_role_name()!='table' else None
  def entry_editor(task):
   for editor in walk(app()):
    if editor.get_role_name()!='button' or editor.get_name()!='Modifier':continue
    row=entry_row(editor)
    if row and any(task in accessible_label(n).lower() for n in walk(row)):
     return editor
  # The welcome flow already opened the entry editor. Close it to test the local icon.
  click('Annuler')
  def wait_for_branch(label):
   wait_for(lambda:any(label in accessible_label(n) for n in walk(app())), label)
  wait_for_branch('Branche Git : main')
  git('switch','-qc','travail/test')
  menu('Affichage','Actualiser')
  wait_for_branch('Branche Git : travail/test')
  git('switch','-q','--detach')
  menu('Affichage','Actualiser')
  wait_for_branch('HEAD détachée · '+git('rev-parse','--short','HEAD').decode().strip())
  git('switch','-q','main')
  menu('Affichage','Actualiser')
  wait_for_branch('Branche Git : main')
  print('Branche active et HEAD détachée vérifiées après actualisation.')
  click('Commit local — push non confirmé')
  wait_for(lambda:any('Ce commit est local.' in Atspi.Text.get_text(n,0,-1)
                      for n in walk(app()) if n.get_role_name()=='status bar' and n.get_text_iface()))
  git('update-ref','refs/remotes/origin/main','HEAD')
  menu('Affichage','Actualiser')
  wait_for(lambda:find('link','Voir le commit sur GitHub'))
  print('Icône Git locale, message au clic et lien GitHub après actualisation vérifiés.')
  click('+ Ajouter une entrée')
  xdo=ctypes.CDLL(ctypes.util.find_library('xdo'))
  xdo.xdo_new.restype=ctypes.c_void_p;xdo.xdo_new.argtypes=[ctypes.c_char_p]
  xd=xdo.xdo_new(None)
  for function in [xdo.xdo_enter_text_window,xdo.xdo_send_keysequence_window]:
   function.argtypes=[ctypes.c_void_p,ctypes.c_ulong,ctypes.c_char_p,ctypes.c_uint]
  window=wait_for(window_id,'Fenêtre principale introuvable')
  subprocess.run(['wmctrl','-ia',window],check=True);time.sleep(.3)
  def is_fullscreen():
   return '_NET_WM_STATE_FULLSCREEN' in subprocess.check_output(['xprop','-id',window,'_NET_WM_STATE'],text=True)
  assert not is_fullscreen()
  xdo.xdo_send_keysequence_window(xd,0,b'F11',12000)
  wait_for(is_fullscreen)
  xdo.xdo_send_keysequence_window(xd,0,b'F11',12000)
  wait_for(lambda:not is_fullscreen())
  print('Entrée et sortie du plein écran vérifiées.')
  xdo.xdo_move_mouse.argtypes=[ctypes.c_void_p,ctypes.c_int,ctypes.c_int,ctypes.c_int]
  xdo.xdo_click_window.argtypes=[ctypes.c_void_p,ctypes.c_ulong,ctypes.c_int]
  def type_text(text,select=True):
   if select:xdo.xdo_send_keysequence_window(xd,int(window,16),b'ctrl+a',12000)
   xdo.xdo_enter_text_window(xd,int(window,16),text.encode(),12000)
  def set_field(name,text,pointer=False):
   target=wait_for(lambda:find('entry',name))
   Atspi.Component.scroll_to(target,Atspi.ScrollType.ANYWHERE)
   if pointer:
    time.sleep(.15)
    rect=Atspi.Component.get_extents(target,Atspi.CoordType.SCREEN)
    xdo.xdo_move_mouse(xd,rect.x+rect.width//2,rect.y+rect.height//2,0)
    xdo.xdo_click_window(xd,0,1)
   assert Atspi.Component.grab_focus(target)
   time.sleep(.1);type_text(text)
   wait_for(lambda:Atspi.Text.get_text(target,0,-1).lower()==text.lower())
  def select_field(name,index):
   target=wait_for(lambda:find('combo box',name))
   Atspi.Component.scroll_to(target,Atspi.ScrollType.ANYWHERE);time.sleep(.2)
   rect=Atspi.Component.get_extents(target,Atspi.CoordType.SCREEN)
   xdo.xdo_move_mouse(xd,rect.x+rect.width//2,rect.y+rect.height//2,0);xdo.xdo_click_window(xd,0,1);time.sleep(.1)
   options=[n for n in walk(target) if n.get_role_name()=='menu item']
   option=options[index]
   assert option.get_action_iface().do_action(0),name
   wait_for(lambda:option.get_state_set().contains(Atspi.StateType.SELECTED),
            f'{name} : la sélection de « {option.get_name()} » a échoué')
  def pointer_click(name):
   target=wait_for(lambda:find('button',name))
   Atspi.Component.scroll_to(target,Atspi.ScrollType.ANYWHERE);time.sleep(.2)
   rect=Atspi.Component.get_extents(target,Atspi.CoordType.SCREEN)
   xdo.xdo_move_mouse(xd,rect.x+rect.width//2,rect.y+rect.height//2,0);xdo.xdo_click_window(xd,0,1)
  set_field('Tâche','Manual <script>data</script>')
  set_field('Description','Description test')
  set_field('Durée (min)','30')
  click('Enregistrer')
  assert not json.loads(project.read_text())['exceptions'], 'Statut obligatoire'
  select_field('Préfixe de la tâche (facultatif)',1)
  target=wait_for(lambda:find('radio button','Done'));assert target.get_action_iface().do_action(0)
  wait_for(lambda:target.get_state_set().contains(Atspi.StateType.CHECKED))
  click('Enregistrer')
  wait_for(lambda:len(json.loads(project.read_text())['exceptions'])==1)
  saved=json.loads(project.read_text())['exceptions'][0]
  assert saved['duration']==30 and saved['name'].lower()=='feat: manual <script>data</script>' and saved['status']=='Done'
  print('Ajout depuis le formulaire et sauvegarde automatique validés.')
  assert wait_for(lambda:entry_editor('feat: manual')).get_action_iface().do_action(0)
  set_field('Durée (min)','45')
  target=wait_for(lambda:find('radio button','WIP'));assert target.get_action_iface().do_action(0)
  wait_for(lambda:target.get_state_set().contains(Atspi.StateType.CHECKED))
  click('Enregistrer')
  wait_for(lambda:json.loads(project.read_text())['exceptions'][0]['duration']==45)
  assert json.loads(project.read_text())['exceptions'][0]['status']=='WIP'
  assert json.loads(project.read_text())['exceptions'][0]['date']==saved['date']
  print('Modification et persistance validées.')
  def search_key(key):
   xdo.xdo_send_keysequence_window(xd,0,key,12000)
  def check_count(label):
   wait_for(lambda:any(accessible_label(n)==label for n in walk(app())),label)
  wait_for(lambda:not find('button','Enregistrer'))
  subprocess.run(['wmctrl','-ia',window],check=True);time.sleep(.2)
  search_key(b'ctrl+f')
  wait_for(lambda:find('entry','Texte à rechercher'))
  type_text('verifiee')
  check_count('1 / 1')
  type_text('description')
  check_count('1 / 2')
  search_key(b'Return')
  check_count('2 / 2')
  search_key(b'shift+Return')
  check_count('1 / 2')
  type_text('introuvable')
  check_count('Aucun résultat')
  search_key(b'Escape')
  wait_for(lambda:not find('entry','Texte à rechercher'))
  print('Recherche au clavier, accents et navigation vérifiés.')
  def open_filters():
   target=wait_for(lambda:next((n for n in walk(app()) if n.get_name()=='Trier et filtrer'),None))
   assert target.get_action_iface().do_action(0)
   wait_for(lambda:find('button','Appliquer'))
  open_filters()
  select_field('Trier par',5)
  click('Appliquer')
  wait_for(lambda:find('button','Réinitialiser'))
  ordered=[accessible_label(n).lower() for n in walk(app())]
  assert next(i for i,t in enumerate(ordered) if 'feat: manual' in t)<next(i for i,t in enumerate(ordered) if 'tâche vérifiée' in t)
  open_filters()
  select_field('Statut',2)
  select_field('Source',2)
  click('Appliquer')
  wait_for(lambda:entry_editor('feat: manual') and not entry_editor('tâche vérifiée'))
  assert any('Total de la sélection : 0h 45m' in accessible_label(n) for n in walk(app()))
  click('Réinitialiser')
  wait_for(lambda:entry_editor('tâche vérifiée'))
  print('Tri global, filtres combinés, total et réinitialisation vérifiés.')
  for label in ['Mode système','Mode sombre','Mode clair','Mode sombre']:
   menu('Affichage','Thème',label)
   wait_for(lambda:any(Atspi.Text.get_text(n,0,-1)==label
                       for n in walk(app()) if n.get_role_name()=='status bar' and n.get_text_iface()))
  print('Trois modes sélectionnés depuis le sous-menu Thème.')
  menu('Affichage','Actualiser')
  menu('Fichier','Enregistrer')
  menu('Configuration','Structure JSON');click('Annuler')
  menu('Configuration','Token','GitHub');click('Enregistrer')
  preferences=d/'config'/'com.gitjournal.desktop'/'settings.json'
  wait_for(lambda:preferences.exists() and json.loads(preferences.read_text()).get('githubToken')=='')
  table=wait_for(lambda:next((n for n in walk(app()) if n.get_role_name()=='table'),None))
  stats_button=wait_for(lambda:find('button','Statistiques'))
  help_button=wait_for(lambda:find('button','Aide'))
  add_button=wait_for(lambda:find('button','+ Ajouter une entrée'))
  def bounds(node):
   return Atspi.Component.get_extents(node,Atspi.CoordType.SCREEN)
  def assert_editor_alignment():
   published=wait_for(lambda:entry_editor('tâche vérifiée'))
   manual=wait_for(lambda:entry_editor('feat: manual'))
   assert abs(bounds(published).x-bounds(manual).x)<=1
   published_offset=bounds(published).y-bounds(entry_row(published)).y
   manual_offset=bounds(manual).y-bounds(entry_row(manual)).y
   assert abs(published_offset-manual_offset)<=1
  def assert_day_groups():
   def day_header(label):
    for header in walk(table):
     if header.get_role_name()=='row header':
      text=' '.join(accessible_label(n) for n in walk(header)).lower()
      if label in text:return header
   first_day=wait_for(lambda:day_header('15 janvier 2024'),
                      'En-tête du 15 janvier 2024 absent du tableau')
   assert any('30 min' in accessible_label(n) for n in walk(first_day))
   commit=entry_row(wait_for(lambda:entry_editor('tâche vérifiée')))
   second_day=wait_for(lambda:day_header('45 min'),
                       'En-tête de la journée de l’entrée manuelle absent')
   manual=entry_row(wait_for(lambda:entry_editor('feat: manual')))
   assert bounds(first_day).y < bounds(commit).y < bounds(second_day).y < bounds(manual).y
  assert_editor_alignment()
  assert_day_groups()
  table_rect,add_rect,stats_rect,help_rect=map(bounds,(table,add_button,stats_button,help_button))
  assert max(add_rect.y+add_rect.height,stats_rect.y+stats_rect.height,help_rect.y+help_rect.height)<=table_rect.y
  assert add_rect.x+add_rect.width<=stats_rect.x
  assert abs((add_rect.y+add_rect.height/2)-(stats_rect.y+stats_rect.height/2))<=2
  assert stats_rect.x+stats_rect.width<=help_rect.x
  assert stats_rect.x>table_rect.x+table_rect.width/2
  editor=wait_for(lambda:find('button','Modifier'))
  subprocess.run(['wmctrl','-ir',window,'-e','0,-1,-1,680,290'],check=True)
  heading=wait_for(lambda:next((n for n in walk(app()) if n.get_role_name()=='column header'
   and n.get_text_iface() and Atspi.Text.get_text(n,0,-1)=='Entrée'),None))
  wait_for(lambda:bounds(heading).width>0 and bounds(help_button).x < help_rect.x)
  assert_editor_alignment()
  assert_day_groups()
  click('Rechercher dans le journal')
  type_text('deuxieme')
  check_count('1 / 1')
  wait_for(lambda:any('Deuxième' in accessible_label(n) for n in walk(app())))
  click('Fermer la recherche')
  print('Date et durée avant les tâches de chaque journée vérifiées dans les deux vues.')
  print('Boutons Modifier alignés avec et sans lien, en vue normale et compacte.')
  xdo.xdo_send_keysequence_window(xd,0,b'ctrl+plus',12000)
  time.sleep(.2)
  fixed_positions=[bounds(n).y for n in (add_button, stats_button, help_button, heading)]
  row_y=bounds(editor).y
  region=wait_for(lambda:next((n for n in walk(app()) if n.get_name()=='Tableau du journal'),None))
  rect=bounds(region)
  assert rect.height>20,rect.height
  xdo.xdo_move_mouse(xd,rect.x+rect.width//2,rect.y+rect.height//2,0)
  for _ in range(3):xdo.xdo_click_window(xd,0,5)
  wait_for(lambda:bounds(editor).y<row_y)
  current_positions=[bounds(n).y for n in (add_button, stats_button, help_button, heading)]
  assert current_positions==fixed_positions,(fixed_positions,current_positions)
  subprocess.run(['wmctrl','-ir',window,'-e','0,-1,-1,680,420'],check=True)
  for zoom_step in range(2,11):
   xdo.xdo_send_keysequence_window(xd,0,b'ctrl+plus',12000)
   if zoom_step not in [5,10]:continue
   time.sleep(.2)
   assert abs(bounds(help_button).width-help_rect.width*(1+zoom_step/10))<=2
   assert bounds(region).height>170,bounds(region).height
   assert Atspi.Component.grab_focus(region)
   xdo.xdo_send_keysequence_window(xd,0,b'Tab',12000)
   focused=wait_for(lambda:next((n for n in walk(app()) if n.get_name()=='Modifier'
    and n.get_state_set().contains(Atspi.StateType.FOCUSED)),None))
   assert bounds(focused).y < bounds(region).y+bounds(region).height
   xdo.xdo_send_keysequence_window(xd,0,b'Return',12000)
   editor_dialog=wait_for(lambda:find('dialog','Modifier une entrée'))
   submit=wait_for(lambda:find('button','Enregistrer'))
   assert bounds(submit).y+bounds(submit).height <= bounds(editor_dialog).y+bounds(editor_dialog).height
   xdo.xdo_send_keysequence_window(xd,0,b'Escape',12000)
   wait_for(lambda:not find('dialog','Modifier une entrée'))
  click('Détails')
  wait_for(lambda:find('dialog','Détail de l’entrée'))
  click('Fermer')
  xdo.xdo_send_keysequence_window(xd,0,b'ctrl+0',12000)
  subprocess.run(['wmctrl','-ir',window,'-e','0,-1,-1,1200,800'],check=True)
  print('En-têtes fixes, affichage compact et modification au clavier à 150 % et 200 % vérifiés.')
  click('Statistiques');wait_for(lambda:find('button','← Retour au journal'))
  names=[accessible_label(n) for n in walk(app())]
  assert any('Évolution de la durée' in name for name in names)
  assert any('Mêmes jours écoulés' in name for name in names)
  assert any('Temps par type de tâche' in name for name in names)
  assert any('Répartition par source' in name for name in names)
  assert any('WIP à revoir (1)' in name for name in names)
  click('feat, 0h 45min, afficher les entrées')
  wait_for(lambda:find('heading','Entrées · feat'))
  pending=wait_for(lambda:next((n for n in walk(app()) if n.get_role_name()=='button' and 'feat: manual' in n.get_name().lower()),None))
  assert pending.get_action_iface().do_action(0)
  wait_for(lambda:not find('button','← Retour au journal'))
  click('Statistiques')
  select_field('Période des statistiques',1)
  wait_for(lambda:any('Évolution de la durée' in accessible_label(n) for n in walk(app())))
  assert any('Répartition des statuts' in name for name in names)
  click('Période précédente')
  click('Période suivante')
  select_field('Période des statistiques',4)
  wait_for(lambda:find('heading','Répartition des statuts'))
  select_field('Mesure de l’évolution',2)
  wait_for(lambda:find('heading','Évolution · Commits Git'))
  select_field('Mesure des répartitions',1)
  wait_for(lambda:find('button','feat, 1, afficher les entrées'))
  select_field('Mesure annuelle',2)
  click('Année précédente')
  click('Année suivante')
  ring=wait_for(lambda:next((n for n in walk(app()) if n.get_role_name()=='button' and n.get_name().startswith('WIP · 1 ·')),None))
  assert ring.get_action_iface().do_action(0)
  wait_for(lambda:find('heading','Entrées · WIP'))
  click('← Retour au journal')
  click('Aide')
  wait_for(lambda:find('heading','Aide RGitJournal'))
  terminal=wait_for(lambda:find('heading','Dans le terminal'))
  assert bounds(terminal).y>bounds(find('heading','Aide RGitJournal')).y
  wait_for(lambda:find('heading','Dans une interface graphique'))
  help_command='git commit -m "feat(utilisateurs): exemple" -m "[45][DONE]" -m "Description"'
  assert any(help_command in accessible_label(n) for n in walk(app()))
  wait_for(lambda:next((n for n in walk(app()) if n.get_role_name()=='image' and n.get_name().startswith('GitKraken avec le titre')),None))
  click('Fermer')
  print('Préférences, statistiques et aide ouvertes et fermées.')
  def native_dialog(title):
   candidate=app()
   if candidate:
    for j in range(candidate.get_child_count()):
     window=candidate.get_child_at_index(j)
     if title in window.get_name():return window
  menu('Configuration','Options avancées')
  assert wait_for(lambda:find('check box','Activer les tags')).get_action_iface().do_action(0)
  click('Ajouter un tag')
  set_field('Nom du tag','Tests')
  set_field('Alias (virgule ou point-virgule)','t')
  click('Enregistrer')
  wait_for(lambda:json.loads(project.read_text()).get('journalTags',{}).get('enabled'))
  close_form=lambda:not find('button','Annuler')
  wait_for(close_form)
  before_tags=json.loads(project.read_text())['exceptions']
  tests_tag=json.loads(project.read_text())['journalTags']['definitions'][0]
  manual_editor=wait_for(lambda:entry_editor('feat: manual'))
  assert manual_editor.get_action_iface().do_action(0)
  select_field('Tag',2)
  set_field('Nom du tag','Code',pointer=True)
  click('Enregistrer')
  wait_for(lambda:len(json.loads(project.read_text())['journalTags']['definitions'])==2)
  wait_for(close_form)
  saved_tags=json.loads(project.read_text())
  code_tag=saved_tags['journalTags']['definitions'][1]
  assert saved_tags['exceptions']==before_tags
  assert saved_tags['journalTags']['assignments']['entry:'+before_tags[0]['id']]==code_tag['id']
  print('Activation, alias Git et création d’un tag depuis une entrée manuelle vérifiés.')
  menu('Configuration','Structure Export')
  select_field('Séparateur',1)
  select_field('Orientation A4',1)
  select_field('Modèle PDF',1)
  for label in ['Date','Inclure les statistiques des entrées exportées','Afficher le titre du projet',
                'Ajouter une colonne de liens vers les sources','Inclure la marque UTF-8 (BOM)']:
   target=wait_for(lambda:find('check box',label))
   assert target.get_action_iface().do_action(0),label
  select_field('Tags',2)
  wait_for(lambda:any('1 entrée(s) à exporter · Tests' in accessible_label(n) for n in walk(app())),
           'Le tag Tests doit sélectionner une entrée dans l’aperçu')
  click('Enregistrer')
  wait_for(close_form,'Le formulaire des options d’export reste ouvert')
  options=json.loads(project.read_text())['exportOptions']
  assert options.get('journalTag')==tests_tag['id'],options
  assert options['statistics'] and options['sourceLinks'] and not options['heading'] and not options['bom']
  assert options['pdfStyle']=='professional'
  assert options['separator']==';' and options['orientation']=='portrait'
  print('Structure Export enregistrée dans le projet.')
  menu('Fichier','Exporter','En CSV')
  select_field('Tags',3)
  wait_for(lambda:any('1 entrée(s) à exporter · Code' in accessible_label(n) for n in walk(app())))
  click('Exporter…')
  native=wait_for(lambda:native_dialog('Exporter le journal en CSV'))
  native_cancel=next(n for n in walk(native) if n.get_role_name()=='button' and n.get_name() in ['Cancel','Annuler'])
  assert native_cancel.get_action_iface().do_action(0)
  wait_for(lambda:not native_dialog('Exporter le journal en CSV'))
  assert find('heading','Exporter en CSV')
  assert json.loads(project.read_text())['exportOptions']==options
  click('Annuler')
  print('Aperçu des filtres et annulation de l’export sans modifier le projet vérifiés.')
  subprocess.run(['wmctrl','-ir',window,'-e','0,-1,-1,680,420'],check=True)
  wait_for(lambda:find('button','Détails'))
  for label,extension in [('CSV','csv'),('PDF','pdf'),('Markdown','md')]:
   menu('Fichier','Exporter','En '+label)
   wait_for(lambda:find('heading','Exporter en '+label))
   wait_for(lambda:any('1 entrée(s) à exporter · Tests' in accessible_label(n) for n in walk(app())))
   assert not any(find('combo box',setting) for extension_label,setting in [('CSV','Séparateur'),('PDF','Orientation A4')] if extension_label!=label)
   if extension=='pdf':
    def preview_page(page):
     wait_for(lambda:any(f'Page {page} / 2' in accessible_label(n) for n in walk(app())),
              'Aperçu PDF absent')
    preview_page(1)
    click('Page suivante')
    preview_page(2)
    click('Agrandir')
    wait_for(lambda:any('125 %' in accessible_label(n) for n in walk(app())))
    click('Page précédente')
    preview_page(1)
   click('Exporter…')
   native=wait_for(lambda:native_dialog('Exporter le journal en '+label))
   save=next(n for n in walk(native) if n.get_role_name()=='button' and n.get_name() in ['Save','Enregistrer'])
   assert save.get_action_iface().do_action(0)
   output=project.with_suffix('.'+extension)
   wait_for(lambda:output.exists() and output.stat().st_size>0)
   if extension=='csv':
    data=output.read_bytes()
    assert data.startswith('Tâche;Description;Durée;Statut;Tags'.encode())
    assert (';'+tests_tag['name']).encode() in data
    assert 'Description (balises) data (balises)\nDeuxième ligne'.encode() in data
    assert 'Statistiques'.encode() in data and b'Done' in data and b'WIP' in data
    assert b'manual' not in data.lower() and b'\r\n' in data
   elif extension=='pdf':
    assert output.read_bytes().startswith(b'%PDF-')
    info=subprocess.check_output(['pdfinfo',str(output)],text=True)
    size=next(line.split() for line in info.splitlines() if line.startswith('Page size:'))
    assert float(size[2]) < float(size[4]),info
    text=subprocess.check_output(['pdftotext','-enc','UTF-8',str(output),'-'],text=True,encoding='utf-8')
    assert 'Tâche vérifiée' in text and 'Total de la sélection' in text and 'Statistiques' in text
    assert 'Commits Git' in text and 'Entrées manuelles' not in text
    assert 'manual' not in text.lower()
   else:
    text=output.read_text(encoding='utf-8')
    assert text.startswith('| Tâche | Description | Durée | Statut | Tags | Lien source |')
    assert '| '+tests_tag['name']+' |' in text
    assert 'Tâche vérifiée' in text and 'Total de la sélection' in text and 'Statistiques' in text
    assert 'Commits Git' in text and 'Entrées manuelles' not in text
    assert '[Voir la source](https://github.com/example/gui-fixture/commit/' in text
    assert 'manual' not in text.lower()
   print(label+' créé depuis la fenêtre Tauri et contenu vérifié.')
   time.sleep(.3)
  subprocess.run(['wmctrl','-ir',window,'-e','0,-1,-1,1200,800'],check=True)
  menu('Configuration','Options avancées')
  click('Supprimer le tag')
  click('Confirmer')
  click('Enregistrer')
  sha=git('rev-parse','HEAD').decode().strip()
  wait_for(lambda:len(json.loads(project.read_text())['journalTags']['definitions'])==1)
  wait_for(close_form)
  assert json.loads(project.read_text())['journalTags']['assignments']['commit:'+sha] is None
  menu('Fichier','Exporter','En CSV')
  wait_for(lambda:any('Le filtre de tag est indisponible' in accessible_label(n) for n in walk(app())))
  click('Exporter…')
  assert native_dialog('Exporter le journal en CSV') is None
  click('Annuler')
  print('Suppression confirmée, retour à Sans tag et blocage du filtre obsolète vérifiés.')
  menu('Fichier','Imprimer')
  native=wait_for(lambda:native_dialog('Print') or native_dialog('Imprimer'))
  cancel=next(n for n in walk(native) if n.get_role_name()=='button' and n.get_name() in ['Cancel','Annuler'])
  assert cancel.get_action_iface().do_action(0)
  print('Dialogue d’impression système vérifié et annulé sans impression physique.')
  time.sleep(.3)
  assert wait_for(lambda:entry_editor('feat: manual')).get_action_iface().do_action(0)
  pointer_click('Supprimer l’entrée manuelle');click('Confirmer')
  wait_for(lambda:not json.loads(project.read_text())['exceptions'])
  click('Modifier');pointer_click('Exclure le commit');click('Confirmer')
  wait_for(lambda:any(e.get('excluded') for e in json.loads(project.read_text())['exceptions']))
  print('Suppression manuelle et exclusion validées depuis les formulaires.')
  proc.terminate();proc.wait(timeout=5)
  proc=subprocess.Popen([str(executable)],env=env,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
  wait_for(lambda:any('Essai Fedora' in n.get_name() for n in walk(app())))
  print('Dernier projet restauré au redémarrage, sans argument de fichier.')
  window=wait_for(window_id,'Fenêtre restaurée introuvable')
  subprocess.run(['wmctrl','-ia',window],check=True)
  git('remote','add','gitlab','https://gitlab.com/example/gui-fixture.git')
  git('update-ref','refs/remotes/gitlab/main','HEAD')
  menu('Fichier','Nouveau projet…')
  set_field('Nom du projet','Nouveau test')
  set_field('Auteur(s) Git (virgule ou point-virgule)','Test')
  set_field('URL du dépôt Git (facultative)','https://gitlab.com/example/gui-fixture.git')
  click('Créer…')
  native=wait_for(lambda:native_dialog('Projet RGitJournal'))
  def accessible_text(n):
   try:
    if not n.get_state_set().contains(Atspi.StateType.EDITABLE):return ''
    return Atspi.Text.get_text(n,0,-1)
   except Exception:return ''
  filename=next(n for n in walk(native) if accessible_text(n)=='projet.gitj')
  rect=Atspi.Component.get_extents(filename,Atspi.CoordType.SCREEN)
  xdo.xdo_move_mouse(xd,rect.x+rect.width//2,rect.y+rect.height//2,0);xdo.xdo_click_window(xd,0,1)
  new_project=repo/'nouveau.gitj';Atspi.EditableText.set_text_contents(filename,str(new_project))
  save=next(n for n in walk(native) if n.get_role_name()=='button' and n.get_name() in ['Save','Enregistrer']);save.get_action_iface().do_action(0)
  wait_for(lambda:new_project.exists());assert json.loads(new_project.read_text())['projectName'].lower()=='nouveau test'
  assert json.loads(new_project.read_text())['repoUrl']=='https://gitlab.com/example/gui-fixture'
  wait_for(lambda:any(n.get_name()=='Voir le commit sur GitLab' for n in walk(app())))
  print('Création du projet et lien GitLab pour le commit local validés.')
  git('-c','core.hooksPath='+str(repo),'-c','commit.gpgsign=false','-c','user.name=Test','-c','user.email=test@example.invalid','commit','--allow-empty','-m','[FIX] Travail à compléter')
  menu('Configuration','Options avancées')
  assert wait_for(lambda:find('check box','Inclure les commits sans durée, avec ou sans statut')).get_action_iface().do_action(0)
  click('Enregistrer')
  wait_for(lambda:entry_editor('[fix] travail'))
  open_filters()
  select_field('Complétude',3)
  click('Appliquer')
  wait_for(lambda:entry_editor('[fix] travail') and not entry_editor('tâche vérifiée'))
  assert entry_editor('[fix] travail').get_action_iface().do_action(0)
  set_field('Description','Correction partielle')
  click('Enregistrer')
  wait_for(close_form)
  patch=json.loads(new_project.read_text())['exceptions'][0]
  assert patch['duration'] is None and not patch['status'] and patch['description'].lower()=='correction partielle'
  click('Réinitialiser')
  click('Statistiques')
  select_field('Période des statistiques',3)
  wait_for(lambda:any('Couverture des durées' in accessible_label(n) and '50' in accessible_label(n) for n in walk(app())))
  click('Exporter les statistiques en PDF…')
  native=wait_for(lambda:native_dialog('Exporter les statistiques en PDF'))
  save=next(n for n in walk(native) if n.get_role_name()=='button' and n.get_name() in ['Save','Enregistrer'])
  assert save.get_action_iface().do_action(0)
  report=new_project.with_suffix('.pdf')
  wait_for(lambda:report.exists() and report.stat().st_size>0)
  text=subprocess.check_output(['pdftotext','-enc','UTF-8',str(report),'-'],text=True,encoding='utf-8')
  assert 'Statistiques' in text and 'Commits complets' in text and 'Statuts' in text and 'Tâche vérifiée' not in text,text
  click('Sans durée · 1 →')
  wait_for(lambda:entry_editor('[fix] travail') and not entry_editor('tâche vérifiée'))
  click('Statistiques')
  wait_for(lambda:any('Durée manquante' in accessible_label(n) for n in walk(app())))
  select_field('Période des statistiques',1)
  click('← Retour au journal')
  assert not entry_editor('tâche vérifiée')
  click('Réinitialiser')
  wait_for(lambda:entry_editor('tâche vérifiée'))
  menu('Fichier','Exporter','En CSV')
  wait_for(lambda:any('2 entrée(s) à exporter' in accessible_label(n) for n in walk(app())))
  assert find('check box','Inclure uniquement les entrées avec une durée renseignée').get_action_iface().do_action(0)
  wait_for(lambda:any('1 entrée(s) à exporter' in accessible_label(n) for n in walk(app())))
  click('Annuler')
  print('Historique étendu, correction partielle, complétude et export avec durée vérifiés.')
  time.sleep(.3);menu('Fichier','Ouvrir un projet…')
  native=wait_for(lambda:native_dialog('Projet RGitJournal'))
  item=wait_for(lambda:next((n for n in walk(native) if n.get_name()==project.name),None))
  rect=Atspi.Component.get_extents(item,Atspi.CoordType.SCREEN)
  xdo.xdo_move_mouse(xd,rect.x+rect.width//2,rect.y+rect.height//2,0);xdo.xdo_click_window(xd,0,1)
  opening=next(n for n in walk(native) if n.get_role_name()=='button' and n.get_name() in ['Open','Ouvrir']);opening.get_action_iface().do_action(0)
  wait_for(lambda:json.loads(preferences.read_text()).get('lastOpenedFile')==str(project))
  print('Ouverture d’un projet existant via le dialogue natif validée.')

  proc.terminate();proc.wait(timeout=5)
  fresh_env={**env,'XDG_CONFIG_HOME':str(d/'welcome-config'),'XDG_DATA_HOME':str(d/'welcome-data')}
  proc=subprocess.Popen([str(executable)],env=fresh_env,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
  window=wait_for(window_id,'Fenêtre d’accueil introuvable')
  subprocess.run(['wmctrl','-ia',window],check=True)
  pointer_click('Créer un journal…')
  wait_for(lambda:find('heading','Nouveau projet'),'Le bouton d’accueil Création doit ouvrir le formulaire')
  click('Annuler')
  click('Ouvrir un journal…')
  wait_for(lambda:native_dialog('Projet RGitJournal'))
  print('Les deux actions de l’écran d’accueil ouvrent le parcours prévu.')

  xdo.xdo_free.argtypes=[ctypes.c_void_p];xdo.xdo_free(xd)



 finally:
  proc.terminate()
  try:proc.wait(timeout=5)
  except subprocess.TimeoutExpired:proc.kill();proc.wait()
  stderr=proc.stderr.read()
  if stderr:print(stderr[-3000:])
