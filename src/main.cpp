// 3D Lite Fast - fast geometry preview, isolated file loader.
#include "scene.h"
#include <QApplication>
#include <QMainWindow>
#include <QOpenGLWidget>
#include <QOpenGLFunctions_3_3_Core>
#include <QOpenGLShaderProgram>
#include <QOpenGLContext>
#include <QSurfaceFormat>
#include <QMatrix4x4>
#include <QFileDialog>
#include <QFileInfo>
#include <QToolBar>
#include <QComboBox>
#include <QLabel>
#include <QTreeWidget>
#include <QSplitter>
#include <QStatusBar>
#include <QMouseEvent>
#include <QWheelEvent>
#include <QKeyEvent>
#include <QDragEnterEvent>
#include <QDropEvent>
#include <QMimeData>
#include <QTimer>
#include <QElapsedTimer>
#include <QFutureWatcher>
#include <QtConcurrent/QtConcurrentRun>
#include <QShortcut>
#include <QSettings>
#include <QSet>
#include <QUrl>
#include <QSlider>
#include <QSignalBlocker>
#include <QAction>
#include <QCloseEvent>
#include <QHash>
#include <QPalette>
#include <QColor>
#include <QCursor>
#include <QProcess>
#include <QTemporaryDir>
#include <QDir>
#include <QFile>
#include <QDateTime>
#include <QStyle>
#include <QVBoxLayout>
#include <QToolButton>
#include <QHBoxLayout>
#include <QDebug>
#include <memory>
#include <limits>
#include <pxr/base/plug/registry.h>
PXR_NAMESPACE_USING_DIRECTIVE
static QVector3D v3(lite::Vec v){return QVector3D(float(v.x),float(v.y),float(v.z));}
static void logStep(const QString&s){
    QFile f(QCoreApplication::applicationDirPath()+"/3DLiteFast.log");
    if(f.open(QIODevice::Append|QIODevice::Text))f.write((QDateTime::currentDateTime().toString(Qt::ISODateWithMs)+" "+s+"\n").toUtf8());
}
class Viewport final:public QOpenGLWidget,protected QOpenGLFunctions_3_3_Core {
public:
    lite::Camera cam;
    lite::Profile profile=lite::Profile::Maya;
    QString rendererError;
    int mode=0;
    QTimer tick;
    QElapsedTimer elapsed;
    QSet<int> keys;
    lite::Drag drag=lite::Drag::None;
    QPointF last;
    bool space=false;
    std::shared_ptr<Scene> pending;
    std::unique_ptr<QOpenGLShaderProgram> shader;
    GLuint vao=0,vbo=0;
    size_t uploaded=0,total=0;
    bool ready=false,changed=false;
    explicit Viewport(QWidget*p=nullptr):QOpenGLWidget(p){
        setFocusPolicy(Qt::StrongFocus);setMouseTracking(true);
        tick.setInterval(16);
        connect(&tick,&QTimer::timeout,this,[this]{
            const double dt=std::clamp(elapsed.restart()/1000.,0.,.1);
            auto pressed=[this](int k){return keys.contains(k)?1.:0.;};
            double f=pressed(Qt::Key_W)-pressed(Qt::Key_S);
            double r=pressed(Qt::Key_D)-pressed(Qt::Key_A);
            double v=pressed(Qt::Key_E)-pressed(Qt::Key_Q);
            if(f||r||v){cam.fly(f,r,v,dt,keys.contains(Qt::Key_Shift));update();}
        });
    }
    ~Viewport()override{if(context()){disconnect(context(),nullptr,this,nullptr);cleanup();}}
    void cleanup(){
        if(!ready||!context()||!context()->isValid())return;
        makeCurrent();glDeleteBuffers(1,&vbo);glDeleteVertexArrays(1,&vao);shader.reset();doneCurrent();
        ready=false;uploaded=0;total=0;
    }
    double aspect()const{return std::max(1,width())/double(std::max(1,height()));}
    void frame(lite::Vec c,double r){cam.frame(c,r,aspect());update();}
    void setScene(std::shared_ptr<Scene> s,bool reframe){
        pending=std::move(s);cam.zUp=pending->zUp;
        if(reframe)frame(pending->center,pending->radius);
        changed=true;update();
    }
protected:
    void initializeGL()override{
        logStep("GL initialize");
        if(!initializeOpenGLFunctions()){rendererError="OpenGL 3.3 required. Check your GPU driver.";return;}
        ready=true;
        connect(context(),&QOpenGLContext::aboutToBeDestroyed,this,[this]{cleanup();},Qt::DirectConnection);
        shader=std::make_unique<QOpenGLShaderProgram>();
        const char *vs=R"(#version 330 core
layout(location=0) in vec3 p;
layout(location=1) in vec3 n;
layout(location=2) in vec3 c;
uniform mat4 mvp; uniform mat4 view;
out vec3 N;out vec3 C;
void main(){gl_Position=mvp*vec4(p,1);N=mat3(view)*n;C=c;})";
        const char *fs=R"(#version 330 core
in vec3 N;in vec3 C;uniform int mode;out vec4 frag;
void main(){vec3 n=normalize(N);if(!gl_FrontFacing)n=-n;
float l=max(dot(n,normalize(vec3(-.35,.65,.8))),0.);
float fill=max(dot(n,normalize(vec3(.8,-.2,.4))),0.);
vec3 c=mode==0?clamp(C,0.,1.):vec3(.62,.65,.69);
vec3 rgb=c*(.25+.67*l+.13*fill)+vec3(.08)*pow(max(n.z,0.),16.);
frag=vec4(mode==2?vec3(.60,.72,.77):pow(clamp(rgb,0.,1.),vec3(1./2.2)),1);})";
        if(!shader->addShaderFromSourceCode(QOpenGLShader::Vertex,vs)||!shader->addShaderFromSourceCode(QOpenGLShader::Fragment,fs)||!shader->link()){
            rendererError=shader->log();return;
        }
        glGenVertexArrays(1,&vao);glGenBuffers(1,&vbo);
        glBindVertexArray(vao);glBindBuffer(GL_ARRAY_BUFFER,vbo);
        for(int i=0;i<3;++i){glEnableVertexAttribArray(i);glVertexAttribPointer(i,3,GL_FLOAT,GL_FALSE,sizeof(Vertex),reinterpret_cast<void*>(size_t(i)*3*sizeof(float)));}
        glBindVertexArray(0);glEnable(GL_DEPTH_TEST);
        changed=bool(pending);logStep("GL ready");
    }
    void paintGL()override{
        if(!ready)return;
        glClearColor(.072f,.073f,.079f,1);glClear(GL_COLOR_BUFFER_BIT|GL_DEPTH_BUFFER_BIT);
        if(!rendererError.isEmpty()||!shader)return;
        if(changed){
            uploaded=0;total=pending?pending->vertices.size():0;changed=false;
            glBindBuffer(GL_ARRAY_BUFFER,vbo);
            glBufferData(GL_ARRAY_BUFFER,GLsizeiptr(total*sizeof(Vertex)),nullptr,GL_STATIC_DRAW);
            if(glGetError()!=GL_NO_ERROR){rendererError="GPU could not allocate geometry buffer.";total=0;return;}
            logStep(QString("Geometry upload start: %1 vertices").arg(qulonglong(total)));
        }
        if(pending&&uploaded<total){
            size_t chunk=std::min(size_t(300000),total-uploaded);
            glBindBuffer(GL_ARRAY_BUFFER,vbo);
            glBufferSubData(GL_ARRAY_BUFFER,GLintptr(uploaded*sizeof(Vertex)),GLsizeiptr(chunk*sizeof(Vertex)),pending->vertices.data()+uploaded);
            uploaded+=chunk;
            if(uploaded<total)QTimer::singleShot(0,this,[this]{update();});
            else logStep("Geometry upload complete");
        }
        if(!uploaded)return;
        QMatrix4x4 view,proj;view.lookAt(v3(cam.position()),v3(cam.center),v3(cam.upAxis()));
        float nearD=float(std::max(cam.radius*1e-5,cam.distance*.001));
        float farD=float(std::max(double(nearD)*10,cam.distance+cam.radius*100));
        proj.perspective(45,float(aspect()),nearD,farD);
        shader->bind();shader->setUniformValue("mvp",proj*view);shader->setUniformValue("view",view);shader->setUniformValue("mode",mode);
        glBindVertexArray(vao);glPolygonMode(GL_FRONT_AND_BACK,mode==2?GL_LINE:GL_FILL);
        glDrawArrays(GL_TRIANGLES,0,GLsizei(uploaded));
        glPolygonMode(GL_FRONT_AND_BACK,GL_FILL);glBindVertexArray(0);shader->release();
    }
    static lite::Button mouse(Qt::MouseButton b){
        return b==Qt::LeftButton?lite::Button::Left:b==Qt::MiddleButton?lite::Button::Middle:b==Qt::RightButton?lite::Button::Right:lite::Button::Other;
    }
    void mousePressEvent(QMouseEvent*e)override{
        if(drag!=lite::Drag::None)return;
        setFocus();last=e->position();auto m=e->modifiers();
        drag=lite::gesture(profile,mouse(e->button()),m.testFlag(Qt::AltModifier),m.testFlag(Qt::ShiftModifier),m.testFlag(Qt::ControlModifier),space);
        if(drag!=lite::Drag::None)grabMouse();
        if(drag==lite::Drag::Fly){setCursor(Qt::BlankCursor);elapsed.start();tick.start();}
    }
    void mouseMoveEvent(QMouseEvent*e)override{
        auto d=e->position()-last;last=e->position();
        switch(drag){
        case lite::Drag::Orbit:cam.orbit(d.x(),d.y());break;
        case lite::Drag::Pan:cam.pan(d.x(),d.y(),height());break;
        case lite::Drag::Dolly:cam.dolly((d.x()-d.y())*.04);break;
        case lite::Drag::Fly:{
            cam.look(d.x(),d.y());
            // Wrap near the viewport edge for continuous game-style free look.
            const auto pos=e->position();
            if(width()>40&&height()>40&&(pos.x()<12||pos.y()<12||pos.x()>width()-12||pos.y()>height()-12)){
                QPoint center=rect().center();last=QPointF(center);
                QCursor::setPos(mapToGlobal(center));
            }
            break;
        }
        default:return;
        }update();
    }
    void stopDrag(){drag=lite::Drag::None;tick.stop();keys.clear();unsetCursor();if(mouseGrabber()==this)releaseMouse();}
    void mouseReleaseEvent(QMouseEvent*e)override{if(e->buttons()==Qt::NoButton||(drag==lite::Drag::Fly&&e->button()==Qt::RightButton))stopDrag();}
    void focusOutEvent(QFocusEvent*e)override{stopDrag();space=false;QOpenGLWidget::focusOutEvent(e);}
    void wheelEvent(QWheelEvent*e)override{cam.dolly(e->angleDelta().y()/120.);update();e->accept();}
    void keyPressEvent(QKeyEvent*e)override{
        if(e->key()==Qt::Key_Space)space=true;
        if(drag==lite::Drag::Fly){keys.insert(e->key());e->accept();}
        else QOpenGLWidget::keyPressEvent(e);
    }
    void keyReleaseEvent(QKeyEvent*e)override{
        if(!e->isAutoRepeat()){keys.remove(e->key());if(e->key()==Qt::Key_Space)space=false;}
        QOpenGLWidget::keyReleaseEvent(e);
    }
};

class MainWindow final:public QMainWindow{
    Viewport*view;
    QTreeWidget*tree;
    QSlider*timeline;
    QLabel*frameLabel,*titleLabel,*hint;
    QAction*payload;
    QProcess*worker=nullptr;
    QFutureWatcher<std::shared_ptr<Scene>> reader;
    std::shared_ptr<Scene> active;
    std::unique_ptr<QTemporaryDir> temp;
    QString pendingPath;
    bool reading=false,pendingFull=false;
    double pendingTime=std::numeric_limits<double>::quiet_NaN();
    QSettings settings{QCoreApplication::applicationDirPath()+"/3DLiteFast.ini",QSettings::IniFormat};
public:
    MainWindow(){
        setWindowTitle("3D Lite Fast");resize(1200,780);setAcceptDrops(true);
        restoreGeometry(settings.value("windowGeometry").toByteArray());
        auto*bar=addToolBar("Viewer");bar->setMovable(false);bar->setIconSize(QSize(20,20));
        auto*op=bar->addAction(style()->standardIcon(QStyle::SP_DirOpenIcon),"Open",this,[this]{
            auto p=QFileDialog::getOpenFileName(this,"Open 3D asset",{},"3D assets (*.usd *.usda *.usdc *.usdz *.obj *.abc *.glb *.gltf)");if(!p.isEmpty())open(p,false);
        });op->setToolTip("Open asset (Ctrl+O)");
        auto*nav=new QComboBox;nav->addItems({"Maya","3ds Max","Blender","Houdini"});nav->setToolTip("Navigation profile");bar->addWidget(nav);
        auto*mode=new QComboBox;mode->addItems({"Shaded","Clay","Wireframe"});bar->addWidget(mode);
        auto*frame=bar->addAction("Fit",this,[this]{if(active)view->frame(active->center,active->radius);});frame->setToolTip("Frame scene (F)");
        payload=bar->addAction("Load payloads",this,[this]{if(active)open(active->path,!active->full);});payload->setVisible(false);
        auto*leftSpacer=new QWidget;leftSpacer->setSizePolicy(QSizePolicy::Expanding,QSizePolicy::Preferred);bar->addWidget(leftSpacer);
        titleLabel=new QLabel("3D Lite Fast");titleLabel->setAlignment(Qt::AlignCenter);bar->addWidget(titleLabel);
        auto*rightSpacer=new QWidget;rightSpacer->setSizePolicy(QSizePolicy::Expanding,QSizePolicy::Preferred);bar->addWidget(rightSpacer);
        auto*hierarchy=bar->addAction("Hierarchy");hierarchy->setCheckable(true);
        auto*full=bar->addAction("⛶",this,[this]{isFullScreen()?showNormal():showFullScreen();});full->setToolTip("Fullscreen (F11)");
        auto*split=new QSplitter;view=new Viewport;tree=new QTreeWidget;
        tree->setHeaderLabels({"Prim","Type"});tree->setMinimumWidth(220);
        auto*container=new QWidget;auto*layout=new QVBoxLayout(container);layout->setContentsMargins(0,0,0,0);layout->setSpacing(0);layout->addWidget(view);
        auto*bottom=new QWidget;auto*bl=new QHBoxLayout(bottom);bl->setContentsMargins(8,4,8,4);
        hint=new QLabel("Drop a 3D asset here");bl->addWidget(hint,1);
        auto*minus=new QToolButton;minus->setText("−");bl->addWidget(minus);
        auto*plus=new QToolButton;plus->setText("+");bl->addWidget(plus);
        auto*fit=new QToolButton;fit->setText("Fit");bl->addWidget(fit);
        connect(minus,&QToolButton::clicked,this,[this]{view->cam.dolly(-1);view->update();});
        connect(plus,&QToolButton::clicked,this,[this]{view->cam.dolly(1);view->update();});
        connect(fit,&QToolButton::clicked,frame,&QAction::trigger);
        layout->addWidget(bottom);
        split->addWidget(container);split->addWidget(tree);split->setStretchFactor(0,1);tree->hide();
        setCentralWidget(split);
        connect(hierarchy,&QAction::toggled,tree,&QWidget::setVisible);
        auto*timebar=new QToolBar("Timeline",this);addToolBar(Qt::BottomToolBarArea,timebar);timebar->setMovable(false);
        frameLabel=new QLabel("Static");timeline=new QSlider(Qt::Horizontal);timeline->setMinimumWidth(400);
        timebar->addWidget(frameLabel);timebar->addWidget(timeline);timebar->hide();
        nav->setCurrentIndex(std::clamp(settings.value("navigation",0).toInt(),0,3));view->profile=lite::Profile(nav->currentIndex());
        connect(nav,&QComboBox::currentIndexChanged,this,[this](int i){view->profile=lite::Profile(i);settings.setValue("navigation",i);view->setFocus();});
        connect(mode,&QComboBox::currentIndexChanged,this,[this](int i){view->mode=i;view->update();view->setFocus();});
        connect(timeline,&QSlider::sliderReleased,this,[this]{if(active)open(active->path,active->full,timeline->value());});
        connect(timeline,&QSlider::valueChanged,this,[this](int x){frameLabel->setText(QString::number(x));});
        connect(&reader,&QFutureWatcher<std::shared_ptr<Scene>>::finished,this,[this,timebar]{
            auto result=reader.result();reading=false;temp.reset();
            if(!pendingPath.isEmpty()){auto p=pendingPath;bool f=pendingFull;auto t=pendingTime;pendingPath.clear();open(p,f,t);return;}
            if(!result->opened){hint->setText("Could not open: "+result->error);logStep(hint->text());return;}
            bool reframe=!active||active->path!=result->path||active->full!=result->full;
            active=result;view->setScene(active,reframe);tree->clear();
            QHash<QString,QTreeWidgetItem*> nodes;
            tree->setUpdatesEnabled(false);
            for(auto&n:active->nodes){
                auto*i=new QTreeWidgetItem({n.name,n.type});
                if(nodes.contains(n.parent))nodes[n.parent]->addChild(i);else tree->addTopLevelItem(i);
                nodes[n.path]=i;
            }
            tree->setUpdatesEnabled(true);
            auto ext=QFileInfo(active->path).suffix().toUpper();
            payload->setVisible(ext.startsWith("USD"));payload->setText(active->full?"Unload payloads":"Load payloads");
            titleLabel->setText(QFileInfo(active->path).fileName());setWindowTitle("3D Lite Fast — "+QFileInfo(active->path).fileName());
            auto lo=active->start,hi=active->end;bool anim=std::isfinite(lo)&&std::isfinite(hi)&&hi>lo&&lo>-1e8&&hi<1e8;
            timebar->setVisible(anim);if(anim){QSignalBlocker block(timeline);timeline->setRange(int(std::floor(lo)),int(std::ceil(hi)));timeline->setValue(int(active->time));frameLabel->setText(QString::number(active->time));}
            hint->setText(QString("%1  |  %2 triangles  |  %3 objects%4").arg(ext).arg(qulonglong(active->vertices.size()/3)).arg(qulonglong(active->nodes.size())).arg(active->truncated?"  |  Preview limit":""));
            if(active->vertices.empty())hint->setText(hint->text()+"  |  No visible geometry; try loading payloads");
            logStep("Scene ready: "+active->path+" "+hint->text());view->setFocus();
        });
        auto*esc=new QShortcut(QKeySequence(Qt::Key_Escape),this);connect(esc,&QShortcut::activated,this,&QWidget::close);
        auto*f=new QShortcut(QKeySequence(Qt::Key_F),this);connect(f,&QShortcut::activated,frame,&QAction::trigger);
        auto*h=new QShortcut(QKeySequence(Qt::Key_H),this);connect(h,&QShortcut::activated,frame,&QAction::trigger);
        auto*o=new QShortcut(QKeySequence::Open,this);connect(o,&QShortcut::activated,op,&QAction::trigger);
        auto*fs=new QShortcut(QKeySequence(Qt::Key_F11),this);connect(fs,&QShortcut::activated,full,&QAction::trigger);
        auto*errors=new QTimer(this);errors->setInterval(500);connect(errors,&QTimer::timeout,this,[this]{if(!view->rendererError.isEmpty())hint->setText(view->rendererError);});errors->start();
    }
    void open(QString path,bool full,double time=std::numeric_limits<double>::quiet_NaN()){
        path=QFileInfo(path).absoluteFilePath();auto ext=QFileInfo(path).suffix().toLower();
        if(!QStringList{"usd","usda","usdc","usdz","obj","abc","glb","gltf"}.contains(ext)){hint->setText("Unsupported 3D format");return;}
        if(reading){pendingPath=path;pendingFull=full;pendingTime=time;return;}
        if(worker){disconnect(worker,nullptr,this,nullptr);worker->kill();worker->deleteLater();worker=nullptr;}
        temp=std::make_unique<QTemporaryDir>();
        if(!temp->isValid()){hint->setText("Unable to create local loader cache");return;}
        auto output=temp->filePath("scene.bin");
        worker=new QProcess(this);worker->setProgram(QCoreApplication::applicationFilePath());
        worker->setArguments({"--extract",path,output,full?"all":"deferred",QString::number(time,'g',17)});
        hint->setText("Opening "+QFileInfo(path).fileName()+"…");logStep("Start isolated loader: "+path);
        connect(worker,&QProcess::errorOccurred,this,[this](QProcess::ProcessError err){if(err==QProcess::FailedToStart&&worker){hint->setText("Loader could not start");worker->deleteLater();worker=nullptr;}});
        connect(worker,qOverload<int,QProcess::ExitStatus>(&QProcess::finished),this,[this,output](int code,QProcess::ExitStatus status){
            auto *p=worker;worker=nullptr;if(p)p->deleteLater();
            if(status!=QProcess::NormalExit||code!=0){hint->setText("Loader stopped unexpectedly; you can open another file.");logStep(hint->text());temp.reset();return;}
            reading=true;reader.setFuture(QtConcurrent::run([output]{return std::make_shared<Scene>(loadScene(output));}));
        });
        worker->start();
    }
protected:
    void dragEnterEvent(QDragEnterEvent*e)override{if(e->mimeData()->hasUrls())e->acceptProposedAction();}
    void dropEvent(QDropEvent*e)override{auto urls=e->mimeData()->urls();if(!urls.isEmpty()&&urls.first().isLocalFile()){open(urls.first().toLocalFile(),false);e->acceptProposedAction();}}
    void closeEvent(QCloseEvent*e)override{
        settings.setValue("windowGeometry",saveGeometry());
        if(worker){disconnect(worker,nullptr,this,nullptr);worker->kill();}
        QMainWindow::closeEvent(e);
    }
};
static void registerBundledPlugins(){
    const auto runtime=QCoreApplication::applicationDirPath()+"/usd-runtime";
    for(const auto&sub:QStringList{"lib/usd","bin/usd","plugin/usd","lib","plugin"}){
        auto dir=runtime+"/"+sub;
        if(QDir(dir).exists())PlugRegistry::GetInstance().RegisterPlugins(QDir::fromNativeSeparators(dir).toUtf8().toStdString()+"/");
    }
}
static int workerMain(int argc,char**argv){
    QCoreApplication app(argc,argv);registerBundledPlugins();auto a=app.arguments();
    if(a.size()<4)return 64;
    bool extract=a[1]=="--extract";
    bool full=extract?(a.size()>4&&a[4]=="all"):a.contains("--load-all");
    double time=std::numeric_limits<double>::quiet_NaN();
    if(extract&&a.size()>5){bool ok=false;double v=a[5].toDouble(&ok);if(ok)time=v;}
    logStep("Worker reading "+a[2]);
    auto s=readScene(a[2],full,time);logStep(QString("Worker geometry complete: %1").arg(qulonglong(s.vertices.size()/3)));
    if(extract)return writeScene(s,a[3])?0:65;
    QJsonObject json{{"opened",s.opened},{"prims",int(s.nodes.size())},{"triangles",int(s.vertices.size()/3)},{"radius",s.radius},{"error",s.error}};
    QFile out(a[3]);if(!out.open(QIODevice::WriteOnly))return 65;
    out.write(QJsonDocument(json).toJson());return s.opened?0:1;
}
int main(int argc,char**argv){
    if(argc>1&&(std::string(argv[1])=="--validate-only"||std::string(argv[1])=="--extract"))return workerMain(argc,argv);
    QSurfaceFormat format;format.setRenderableType(QSurfaceFormat::OpenGL);format.setVersion(3,3);
    format.setProfile(QSurfaceFormat::CoreProfile);format.setDepthBufferSize(24);format.setSamples(0);QSurfaceFormat::setDefaultFormat(format);
    QApplication app(argc,argv);app.setApplicationName("3D Lite Fast");app.setStyle("Fusion");
    app.setStyleSheet("QMainWindow,QWidget{background:#1b1b1c;color:#e8e8e8;} QToolBar{background:#1b1b1c;border:0;padding:3px;spacing:5px;} QToolButton{background:#242425;border:0;border-radius:3px;padding:6px;} QToolButton:hover{background:#383839;} QToolButton:checked{background:#126178;} QComboBox{background:#222223;border:1px solid #393939;padding:6px 8px;} QComboBox QAbstractItemView{selection-background-color:#236a7a;} QLabel{background:transparent;} QTreeWidget{background:#19191a;border:0;} QSplitter::handle{background:#343434;}");
    logStep("Application start");MainWindow w;w.show();if(app.arguments().size()>1)w.open(app.arguments().at(1),false);return app.exec();
}
